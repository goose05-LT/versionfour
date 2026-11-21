// Copy the plan matrix from this machine's database to production.
//
// Why this exists: a deploy carries files, not rows. The plans, inclusions
// and cells somebody builds locally stay local, and after the first deploy
// of the Plans screen that gap is a day's typing.
//
//   node --env-file=.env scripts/copy-plans-to-production.mjs --check
//   node --env-file=.env scripts/copy-plans-to-production.mjs --dry-run
//   node --env-file=.env scripts/copy-plans-to-production.mjs
//
// --check   reads this machine only and says what would be copied
// --dry-run connects to production and reports, writing nothing
//
// It is idempotent: running it twice changes nothing the second time.
//
// The production connection string is read from App Service by `az` and
// never printed, not by this script and not in an error message. Nothing is
// deleted in production: rows that are already there are left alone, except
// the two seeded plan groups, whose names are brought into line.
//
// Reaching the production database needs a firewall rule, which is yours to
// open and yours to close. See docs/AZURE.md.

import { execFileSync, execSync } from 'node:child_process';
import pg from 'pg';

pg.types.setTypeParser(1082, (v) => v);

const TENANT = '6d6f1d42-0001-4000-8000-00000000f4f4';
const CHECK = process.argv.includes('--check');
const DRY = process.argv.includes('--dry-run');

// Tables in the order their foreign keys allow.
const TABLES = [
  'plans',
  'plan_feature_groups',
  'plan_features',
  'plan_feature_values',
  'feature_links',
  'plan_feature_scope',
  'plan_agreement_mappings',
];

const COUNTED = ['plan_groups', ...TABLES];

function hide(message) {
  return String(message).replace(/postgres(ql)?:\/\/\S+/gi, '[connection string]');
}

function productionUrl() {
  // Read straight from App Service. Nobody has to paste a secret anywhere,
  // and it is never written to a file.
  //
  // On Windows `az` is az.cmd, which Node will not spawn directly: it fails
  // with ENOENT and nothing explains why. There it goes through the shell as
  // one fixed string, rather than an args array plus shell, which Node has
  // deprecated because those arguments are concatenated and not escaped.
  // Nothing here is interpolated either way.
  const windows = process.platform === 'win32';
  const options = { encoding: 'utf8', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  let raw;
  try {
    raw = windows
      ? execSync(
        'az webapp config appsettings list -g versionfour-rg -n versionfour-lindentech'
        + ' --query "[?name==\'DATABASE_URL\'].value" -o tsv',
        options,
      ).trim()
      : execFileSync('az', [
        'webapp', 'config', 'appsettings', 'list',
        '-g', 'versionfour-rg', '-n', 'versionfour-lindentech',
        '--query', "[?name=='DATABASE_URL'].value", '-o', 'tsv',
      ], options).trim();
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error('az is not on the PATH of this shell. Open a terminal where `az account show` works and run this there.');
    }
    throw new Error(`az could not read the app settings: ${hide(err.stderr || err.message)}`);
  }

  if (!raw) {
    throw new Error('App Service returned no DATABASE_URL. Check `az account show` is the Version Four subscription.');
  }
  return raw;
}

const localUrl = process.env.DATABASE_URL;
if (!localUrl) {
  console.error('No DATABASE_URL. Run this with --env-file=.env');
  process.exit(1);
}

const local = new pg.Pool({ connectionString: localUrl, max: 2 });
let prod = null;

async function readLocal() {
  const counts = {};
  for (const table of COUNTED) {
    const { rows } = await local.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL`,
      [TENANT],
    );
    counts[table] = rows[0].n;
  }
  return counts;
}

// Anything pointing outside the plan tables would need its ids translated,
// because standards, domains, processes and clients are seeded or imported
// separately in each database and do not share ids. Refuse rather than write
// a row that points at the wrong thing.
async function refusals() {
  const checks = [
    ['plan_features', 'standard_id', 'inclusions pointing at a standard'],
    ['plan_features', 'domain_id', 'inclusions pointing at a technology domain'],
    ['plan_feature_groups', 'domain_id', 'bands pointing at a technology domain'],
    ['feature_links', 'process_template_id', 'links pointing at a process'],
    ['feature_links', 'standard_id', 'links pointing at a standard'],
    ['plan_agreement_mappings', 'plan_id', null],
  ];
  const found = [];
  for (const [table, column, label] of checks) {
    if (!label) continue;
    const { rows } = await local.query(
      `SELECT count(*)::int AS n FROM ${table}
        WHERE tenant_id = $1 AND deleted_at IS NULL AND ${column} IS NOT NULL`,
      [TENANT],
    );
    if (rows[0].n) found.push(`${rows[0].n} ${label}`);
  }

  for (const [table, label] of [
    ['client_plans', 'clients put on a plan'],
    ['client_inclusions', 'client overrides'],
  ]) {
    const { rows } = await local.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL`,
      [TENANT],
    );
    if (rows[0].n) found.push(`${rows[0].n} ${label}`);
  }
  return found;
}

async function copy() {
  // --- the two seeded plan groups, matched on their key -------------------
  const { rows: localGroups } = await local.query(
    `SELECT id, key, name, description, position FROM plan_groups
      WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY position`,
    [TENANT],
  );
  const { rows: prodGroups } = await prod.query(
    `SELECT id, key FROM plan_groups WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [TENANT],
  );
  const prodByKey = new Map(prodGroups.map((g) => [g.key, g.id]));
  const groupMap = new Map();

  for (const g of localGroups) {
    const existing = prodByKey.get(g.key);
    if (existing) {
      if (!DRY) {
        await prod.query(
          `UPDATE plan_groups SET name = $2, description = $3, position = $4, updated_at = now()
            WHERE id = $1`,
          [existing, g.name, g.description, g.position],
        );
      }
      groupMap.set(g.id, existing);
      console.log(`   plan group ${g.key.padEnd(10)} already there, name brought into line`);
    } else {
      if (!DRY) {
        await prod.query(
          `INSERT INTO plan_groups (id, tenant_id, key, name, description, position)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
          [g.id, TENANT, g.key, g.name, g.description, g.position],
        );
      }
      groupMap.set(g.id, g.id);
      console.log(`   plan group ${g.key.padEnd(10)} created`);
    }
  }
  console.log('');

  for (const table of TABLES) {
    const { rows } = await local.query(`SELECT * FROM ${table} WHERE tenant_id = $1`, [TENANT]);
    let written = 0;

    for (const row of rows) {
      const mapped = { ...row };
      if (Object.prototype.hasOwnProperty.call(mapped, 'plan_group_id') && mapped.plan_group_id) {
        mapped.plan_group_id = groupMap.get(mapped.plan_group_id) ?? mapped.plan_group_id;
      }
      const cols = Object.keys(mapped);
      if (DRY) { written += 1; continue; }
      const res = await prod.query(
        `INSERT INTO ${table} (${cols.join(', ')})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
         ON CONFLICT (id) DO NOTHING`,
        cols.map((c) => mapped[c]),
      );
      written += res.rowCount;
    }
    console.log(`   ${table.padEnd(26)} ${String(rows.length).padStart(4)} read  ${String(written).padStart(4)} ${DRY ? 'would be written' : 'written'}`);
  }
}

try {
  const localCounts = await readLocal();
  const blockers = await refusals();

  console.log(CHECK ? 'What is here, and what would be copied\n' : (DRY ? 'Dry run, nothing is written\n' : 'Copying\n'));

  if (blockers.length) {
    console.log('This script only copies the plan tables. These point outside them and');
    console.log('would land on the wrong rows, because ids are not shared between the');
    console.log('two databases:\n');
    for (const line of blockers) console.log(`   ${line}`);
    console.log('\nRefusing rather than writing something wrong. Ask for the mapping to');
    console.log('be added before copying.');
    process.exitCode = 1;
  } else if (CHECK) {
    for (const table of COUNTED) {
      console.log(`   ${table.padEnd(26)} ${String(localCounts[table]).padStart(4)}`);
    }
    console.log('\nNothing points outside the plan tables, so this is safe to copy.');
  } else {
    prod = new pg.Pool({
      connectionString: productionUrl(),
      max: 2,
      ssl: { rejectUnauthorized: false },
    });

    await copy();

    console.log('\nCounts, here then production:');
    let allMatch = true;
    for (const table of COUNTED) {
      const { rows } = await prod.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL`,
        [TENANT],
      );
      const same = localCounts[table] === rows[0].n;
      if (!same && !DRY) allMatch = false;
      console.log(`   ${table.padEnd(26)} ${String(localCounts[table]).padStart(4)}  ${String(rows[0].n).padStart(4)}  ${same ? 'match' : (DRY ? 'not yet' : 'DIFFERENT')}`);
    }
    if (!DRY) {
      console.log(allMatch
        ? '\nEverything matches. Close the firewall rule now.'
        : '\nSomething does not match. Close the firewall rule, then look at the rows above.');
    }
  }
} catch (err) {
  console.error('failed:', hide(err.message));
  process.exitCode = 1;
} finally {
  await local.end();
  if (prod) await prod.end();
}
