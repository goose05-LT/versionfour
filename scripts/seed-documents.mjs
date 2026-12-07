// A believable amount of documentation, in the local database only.
//
//   node --env-file=.env scripts/seed-documents.mjs
//   node --env-file=.env scripts/seed-documents.mjs --remove
//
// Why this exists. On 7 December 2026 production held four documents
// across sixty-five clients, and the question on the table was whether
// the way documents are listed survives a client with two hundred of
// them. That cannot be answered by looking at four. So this writes a
// few hundred, and the screens get judged at the size they will
// actually meet rather than the size they are today.
//
// Two rules it follows, both from CLAUDE.md.
//
// Nothing invented is attached to a real client. The documents here go
// to clients this script creates and names "Seed Co 01" and so on, so
// nobody opens Baldivis Veterinary Hospital and reads a runbook that
// was generated. Made up documentation sitting under a real client's
// name is the exact failure this product exists to prevent, and it
// does not become safe by being local.
//
// Everything it writes carries the tag 'seed', and --remove deletes
// every row carrying it along with the clients. So the way out is as
// short as the way in.
//
// It refuses to run against anything but a local database.

import config from '../src/config.js';
import { closePool, query } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import * as tenantStore from '../src/stores/tenantStore.js';

const LOCAL = /^(postgres(ql)?:\/\/)?[^@]*@?(localhost|127\.0\.0\.1)(:|\/)/i;
const TAG = 'seed';
const PREFIX = 'Seed Co ';

function refuse(why) {
  console.error(`seed-documents refuses to run: ${why}`);
  process.exit(1);
}

if (config.isProduction) refuse('NODE_ENV is production');
if (!LOCAL.test(String(config.databaseUrl ?? ''))) {
  refuse('DATABASE_URL does not point at localhost');
}

const remove = process.argv.includes('--remove');

// Deterministic, so two runs produce the same library and a screenshot
// from yesterday still matches. Mulberry32.
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261207);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const chance = (p) => rand() < p;

// Titles that read like the real thing without being about anybody.
// Each domain gets its own, because a library where every document is
// called "How to do the thing" tells us nothing about whether the
// screen is readable.
const SUBJECTS = {
  'how-to': [
    'add a user', 'remove a user', 'reset a password', 'restore a file',
    'add a site to the VPN', 'onboard a new starter', 'offboard a leaver',
    'issue a replacement laptop', 'set up a shared mailbox',
    'grant access to a folder', 'rotate a service account',
    'add a printer', 'enrol a phone', 'extend a mailbox quota',
  ],
  troubleshooting: [
    'users cannot sign in', 'mail is delayed', 'the VPN drops',
    'backups are failing', 'a site is offline', 'printing is slow',
    'a laptop will not enrol', 'the firewall is dropping traffic',
    'certificates have expired', 'disk space is low',
  ],
  reference: [
    'the switch port map', 'the licence inventory', 'the backup schedule',
    'the escalation contacts', 'the maintenance window',
    'the firewall rule set', 'the DNS records', 'the wireless plan',
    'the server inventory', 'the change calendar',
  ],
};

const TAGS = [
  'entra', 'microsoft365', 'ninja', 'unifi', 'meraki', 'veeam', 'sharepoint',
  'firewall', 'wireless', 'vpn', 'backup', 'printing', 'telephony',
  'onboarding', 'offboarding', 'licensing', 'dns', 'certificates',
];

const KINDS = ['how-to', 'troubleshooting', 'reference'];

function titleFor(kind, domainName) {
  const subject = pick(SUBJECTS[kind]);
  if (kind === 'how-to') return `How to ${subject}`;
  if (kind === 'troubleshooting') return `Troubleshooting: ${subject}`;
  return `Reference: ${subject} (${domainName})`;
}

function bodyFor(kind) {
  // Some documents are deliberately empty. "Nothing written" is a real
  // state the screens have to show, and a seed where everything is
  // complete would hide the one flag that matters most.
  if (chance(0.18)) return { sections: [] };
  // { key, title, text }, which is what normaliseBody produces and
  // what describedness reads. Getting this wrong is not cosmetic: a
  // section whose prose is under the wrong property counts as
  // unwritten, and the first run of this seed made all 417 documents
  // report "nothing written", which is the flag the new screens exist
  // to surface.
  const sections = [
    { key: 'overview', title: 'Overview', text: 'What this covers and when somebody needs it.' },
  ];
  if (kind !== 'reference') {
    sections.push({ key: 'before', title: 'Before you start', text: 'What has to be true first.' });
    sections.push({
      key: 'steps',
      title: kind === 'how-to' ? 'Steps' : 'Working through it',
      text: '1. The first thing.\n2. The next thing.\n3. How you know it worked.',
    });
  } else {
    sections.push({ key: 'details', title: 'Details', text: 'The values, as they stand.' });
  }
  if (chance(0.4)) {
    sections.push({ key: 'internal', title: 'Internal notes', text: 'Things only we need.' });
  }
  return { sections };
}

function tagsFor(n = 3) {
  const out = new Set([TAG]);
  for (let i = 0; i < n; i += 1) out.add(pick(TAGS));
  return [...out];
}

// Spread over the last two years, so "updated" sorts into something
// other than one afternoon, and some reviews are genuinely overdue.
function someDate(daysBack) {
  const d = new Date();
  d.setDate(d.getDate() - Math.floor(rand() * daysBack));
  return d;
}

await migrate();

const tenant = await tenantStore.findBySlug(config.tenantSlug);
if (!tenant) refuse(`no tenant for slug ${config.tenantSlug}`);

if (remove) {
  const docs = await query(
    `DELETE FROM documents WHERE tenant_id = $1 AND $2 = ANY (tags) RETURNING id`,
    [tenant.id, TAG],
  );
  // Children before parents, deepest first.
  //
  // The first version deleted the documents, failed on the clients
  // because sites still pointed at them, and left a half removed seed
  // that the next run then doubled. A cleanup that only works the
  // first time is not a cleanup.
  //
  // Anything hanging off a seeded client goes, tag or no tag: a
  // process adopted or a document written by hand while testing is
  // exactly what blocks the delete, and it has no business outliving
  // the client it was on.
  const CHILDREN = [
    ['checklist_run_items', 'run_id IN (SELECT id FROM checklist_runs WHERE client_id = ANY ($2))'],
    ['checklist_runs', 'client_id = ANY ($2)'],
    ['client_process_steps', 'client_process_id IN (SELECT id FROM client_processes WHERE client_id = ANY ($2))'],
    ['client_processes', 'client_id = ANY ($2)'],
    ['documents', 'client_id = ANY ($2)'],
    ['sites', 'client_id = ANY ($2)'],
  ];

  const { rows: seeded } = await query(
    `SELECT id FROM clients WHERE tenant_id = $1 AND name LIKE $2`,
    [tenant.id, `${PREFIX}%`],
  );
  const ids = seeded.map((row) => row.id);

  const removed = {};
  for (const [table, where] of CHILDREN) {
    const result = await query(
      `DELETE FROM ${table} WHERE tenant_id = $1 AND ${where}`,
      [tenant.id, ids],
    );
    if (result.rowCount) removed[table] = result.rowCount;
  }

  const clients = await query(
    `DELETE FROM clients WHERE tenant_id = $1 AND id = ANY ($2)`,
    [tenant.id, ids],
  );

  const said = Object.entries(removed).map(([t, n]) => `${n} ${t}`).join(', ');
  // The first delete took everything carrying the tag, the universal
  // ones included, since those hang off our own company row and not
  // off a seeded client.
  console.log(`removed ${docs.rowCount} tagged documents, ${clients.rowCount} clients`
    + (said ? `, and ${said}` : ''));
  await closePool();
  process.exit(0);
}

const { rows: existing } = await query(
  `SELECT count(*)::integer AS n FROM documents WHERE tenant_id = $1 AND $2 = ANY (tags)`,
  [tenant.id, TAG],
);
if (existing[0].n > 0) {
  refuse(`${existing[0].n} seeded documents are already here. Run with --remove first.`);
}

const { rows: domains } = await query(
  `SELECT id, name FROM technology_domains
    WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY position`,
  [tenant.id],
);
if (!domains.length) refuse('no technology domains, so there is nothing to file against');

const { rows: self } = await query(
  `SELECT id FROM clients WHERE tenant_id = $1 AND is_self = true AND deleted_at IS NULL`,
  [tenant.id],
);
if (!self.length) refuse('no self client, which is what universal documents hang off');
const selfId = self[0].id;

const { rows: users } = await query(
  `SELECT id FROM users WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`,
  [tenant.id],
);
const authorId = users[0]?.id ?? null;

async function writeDocument({ clientId, scope, domainId, siteId = null, insteadOfId = null }) {
  const kind = pick(KINDS);
  const domainName = domains.find((d) => d.id === domainId)?.name ?? 'General';
  const updated = someDate(700);
  // A third of them are overdue a review, because that chip is one of
  // the things the new list has to make findable.
  const reviewDue = chance(0.33)
    ? new Date(Date.now() - Math.floor(rand() * 400) * 86400000)
    : new Date(Date.now() + Math.floor(rand() * 400) * 86400000);
  const status = chance(0.12) ? 'draft' : (chance(0.05) ? 'superseded' : 'current');

  const { rows } = await query(
    `INSERT INTO documents
       (tenant_id, client_id, domain_id, site_id, title, kind, summary, body,
        tags, scope, status, review_due, instead_of_id,
        created_by, updated_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::text[], $10, $11, $12, $13,
             $14, $14, $15, $15)
     RETURNING id`,
    [
      tenant.id, clientId, domainId, siteId,
      titleFor(kind, domainName), kind,
      chance(0.8) ? 'One line about what this is for.' : null,
      JSON.stringify(bodyFor(kind)),
      tagsFor(), scope, status, reviewDue, insteadOfId,
      authorId, updated,
    ],
  );
  return rows[0].id;
}

// --- the documents that apply everywhere -----------------------------------

const universalIds = [];
for (let i = 0; i < 40; i += 1) {
  universalIds.push(await writeDocument({
    clientId: selfId, scope: 'universal', domainId: pick(domains).id,
  }));
}
console.log(`wrote ${universalIds.length} universal documents`);

// --- clients of our own, and their documentation ---------------------------
//
// Uneven on purpose. A client with four documents and a client with
// two hundred are different screens, and the list has to be right on
// both. The 200 is the one that matters.

const SIZES = [200, 90, 45, 30, 18, 11, 6, 2, 0];
let written = 0;

for (const [i, size] of SIZES.entries()) {
  const name = `${PREFIX}${String(i + 1).padStart(2, '0')}`;
  const { rows: made } = await query(
    `INSERT INTO clients (tenant_id, name, status, source)
     VALUES ($1, $2, 'active', 'hand')
     RETURNING id`,
    [tenant.id, name],
  );
  const clientId = made[0].id;

  // A couple of sites each, so the site filter has something to do.
  const siteIds = [];
  for (const siteName of ['Head office', 'Warehouse']) {
    const { rows: site } = await query(
      `INSERT INTO sites (tenant_id, client_id, name, status, source)
       VALUES ($1, $2, $3, 'active', 'hand') RETURNING id`,
      [tenant.id, clientId, siteName],
    );
    siteIds.push(site[0].id);
  }

  for (let n = 0; n < size; n += 1) {
    await writeDocument({
      clientId, scope: 'client',
      domainId: pick(domains).id,
      siteId: chance(0.3) ? pick(siteIds) : null,
    });
    written += 1;
  }

  // A few of them do a universal thing their own way. This is the
  // state the client page now exists to surface, so the seed has to
  // contain it or we are testing the easy half.
  if (size >= 18) {
    const departs = [...universalIds].sort(() => rand() - 0.5).slice(0, 3);
    for (const universalId of departs) {
      await writeDocument({
        clientId, scope: 'client',
        domainId: pick(domains).id,
        insteadOfId: universalId,
      });
      written += 1;
    }
  }

  console.log(`  ${name}: ${size} documents${size >= 18 ? ' plus 3 exceptions' : ''}`);
}

console.log(`wrote ${written} client documents across ${SIZES.length} seeded clients`);
console.log(`every row carries the tag '${TAG}'. Remove them with --remove.`);

await closePool();
