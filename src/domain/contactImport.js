// A client's own people, from Halo.
//
// Pure. No database, no network.
//
// Halo holds 29,878 contacts. 44% of them have no email address, 970 of
// the first 5,000 are service accounts and 1,190 have left. The filter is
// what makes this usable, exactly as it was for clients, and the rule is
// the same: **what was left out is listed with the reason, counted
// exactly.** A filter nobody can see the effect of is a filter nobody can
// trust.

export const DEFAULT_FILTER = Object.freeze({
  // Somebody who has left. Off, but it is a question worth asking of a
  // client, so it is a switch rather than a decision baked in.
  includeInactive: false,
  // A shared mailbox is not a person to ring. Halo's own flag, which is
  // true on 2,321 of 3,257 sampled and catches most of them.
  includeServiceAccounts: false,
  // Halo's flag is not complete. "Team Board Room System" is not flagged,
  // and neither are some scanners and no-reply addresses. This is a guess
  // based on the name, so it is off by default and everything it catches
  // is listed by name, because a heuristic that silently drops people is
  // the worst kind.
  excludeAutomated: false,
  // For a client with 302 contacts, Halo's own key contact flag may be the
  // only sensible import.
  importantOnly: false,
  // 44% of Halo's contacts have no address. A contact with no way to reach
  // them is a name, and a list of names is not a contact list.
  requireEmail: true,
});

export function normaliseFilter(filter) {
  const source = filter ?? {};
  const bool = (key) => (
    typeof source[key] === 'boolean' ? source[key] : DEFAULT_FILTER[key]
  );
  return {
    includeInactive: bool('includeInactive'),
    includeServiceAccounts: bool('includeServiceAccounts'),
    excludeAutomated: bool('excludeAutomated'),
    importantOnly: bool('importantOnly'),
    requireEmail: bool('requireEmail'),
  };
}

// Halo has no field for an API user, a system account or a room. It has
// `isserviceaccount`, which somebody ticks, and which is true on 2,321 of
// 3,257 sampled and missing on the rest: "Team Board Room System" is not
// flagged, and neither is every scanner.
//
// So this is a guess, from the name and the address, and it is treated as
// one: off unless somebody turns it on, and every single thing it catches
// is listed by name so the guess can be checked. A pattern that silently
// removes people from a contact list is the worst thing in this file.
const AUTOMATED = new RegExp([
  'no-?reply', 'do-?not-?reply', 'donotreply',
  // "api" on its own is a person's name. Api Nguyen is somebody, and a
  // pattern that quietly removes them from a contact list is worse than a
  // scanner being in one. So it has to be API-something, or api in an
  // address, before this says anything.
  'api[\\s_-]?(user|account|service|key|integration|access)',
  '(^|[^a-z])api[-_@]',
  'service account', 'svc[-_]', '\\bsvc\\b',
  'scanner', 'printer', 'copier', 'photocopier',
  'board ?room', 'meeting ?room', 'conference ?room', '\\broom\\b',
  'directory synchron', 'dirsync', 'azuread',
  'dhcp', 'sql ?service', 'backup ?service',
  'mailbox', 'postmaster', 'webmaster', 'noc@', 'alerts?@', 'monitoring@',
].join('|'), 'i');

export function looksAutomated(contact) {
  if (!contact) return false;
  return AUTOMATED.test(`${contact.name ?? ''} ${contact.email ?? contact.emailAsWritten ?? ''}`);
}

function trimmed(value) {
  if (typeof value !== 'string') return null;
  const out = value.trim();
  return out === '' ? null : out;
}

function lowered(value) {
  const out = trimmed(value);
  return out === null ? null : out.toLowerCase();
}

// Halo lets anything into the address field, and a real import turned up
// a contact whose email was "akanksha". A field that is not an address is
// not an address, and treating it as one puts a mailto link on a screen
// that goes nowhere.
const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isAddress(value) {
  return typeof value === 'string' && ADDRESS.test(value.trim());
}

// One Halo contact, shaped down to what this feature uses. Field names
// checked against a live /Users response on 23/11/2026.
export function normaliseContact(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const haloId = Number.parseInt(raw.id, 10);
  if (!Number.isFinite(haloId)) return null;

  return {
    haloId,
    haloClientId: raw.client_id == null ? null : Number(raw.client_id),
    // site_id comes back as a float, which is Halo rather than a mistake.
    haloSiteId: raw.site_id_int == null
      ? (raw.site_id == null ? null : Math.trunc(Number(raw.site_id)))
      : Number(raw.site_id_int),
    name: trimmed(raw.name) ?? trimmed([raw.firstname, raw.surname].filter(Boolean).join(' ')),
    firstName: trimmed(raw.firstname),
    lastName: trimmed(raw.surname),
    jobTitle: trimmed(raw.title),
    // Kept only if it is an address. What Halo actually had is kept beside
    // it, because "the email field says akanksha" is a thing somebody
    // should fix rather than a thing to hide.
    email: isAddress(raw.emailaddress) ? lowered(raw.emailaddress) : null,
    emailAsWritten: lowered(raw.emailaddress),
    // The preferred number first, because that is what Halo calls it and
    // what somebody would ring.
    phone: trimmed(raw.phonenumber) ?? trimmed(raw.phonenumber_preferred) ?? trimmed(raw.sitephonenumber),
    mobile: trimmed(raw.mobilenumber) ?? trimmed(raw.mobilenumber2),
    // Halo has two flags with nearly the same name and they do not always
    // agree. Either one means somebody marked them.
    isKeyContact: raw.isimportantcontact === true || raw.isimportantcontact2 === true,
    isServiceAccount: raw.isserviceaccount === true,
    inactive: raw.inactive === true,
    isProspect: raw.is_prospect === true,
    linkedAgentId: Number(raw.linked_agent_id) > 0 ? Number(raw.linked_agent_id) : null,
    entraOid: trimmed(raw.azureoid),
  };
}

export function normaliseContacts(rows) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const contact = normaliseContact(raw);
    if (!contact || !contact.name || seen.has(contact.haloId)) continue;
    seen.add(contact.haloId);
    out.push(contact);
  }
  return out;
}

// Why a contact did not come in, in the words somebody would use.
export const REASONS = {
  inactive: 'has left, according to Halo',
  serviceAccount: 'is a service account rather than a person, according to Halo',
  automated: 'looks automated from its name, which is a guess rather than a flag',
  prospect: 'is a prospect rather than a customer',
  notImportant: 'is not flagged as an important contact in Halo',
  noEmail: 'has no email address in Halo',
  badEmail: 'has something in the email field that is not an address',
  noName: 'has no name in Halo',
};

export function excludedBy(contact, filter) {
  const rules = normaliseFilter(filter);
  if (!contact.name) return 'noName';
  if (contact.isProspect) return 'prospect';
  if (contact.inactive && !rules.includeInactive) return 'inactive';
  if (contact.isServiceAccount && !rules.includeServiceAccounts) return 'serviceAccount';
  if (rules.excludeAutomated && looksAutomated(contact)) return 'automated';
  if (rules.importantOnly && !contact.isKeyContact) return 'notImportant';
  if (rules.requireEmail && !contact.email) {
    // Said apart, because one is a gap and the other is a mistake somebody
    // can go and fix in Halo this afternoon.
    return contact.emailAsWritten ? 'badEmail' : 'noEmail';
  }
  return null;
}

// What an import would do, worked out without doing any of it.
//
// `existing` is what is already here for this client, keyed by halo id.
// A contact typed by hand has no halo id and is never touched: hand
// written beats imported, and an import that cannot see a row cannot
// overwrite it.
export function planContactImport(contacts, existing = [], filter = DEFAULT_FILTER) {
  const rules = normaliseFilter(filter);
  const byHaloId = new Map(
    existing.filter((row) => row.haloId != null).map((row) => [Number(row.haloId), row]),
  );

  const create = [];
  const update = [];
  const excluded = new Map();
  // Already here, and the filter would now leave them out. Tightening a
  // filter does not reach back and remove what a looser one brought in,
  // and somebody who ticks "leave out board rooms" expecting the board
  // rooms to go needs telling that they are still there.
  const nowExcluded = [];
  let unchanged = 0;

  for (const contact of contacts) {
    const why = excludedBy(contact, rules);
    if (why) {
      const here = byHaloId.get(contact.haloId);
      if (here) nowExcluded.push({ ...here, reason: why, text: REASONS[why] });
      if (!excluded.has(why)) excluded.set(why, { reason: why, text: REASONS[why], count: 0, sample: [] });
      const bucket = excluded.get(why);
      bucket.count += 1;
      // A guess lists everything it caught. A flag somebody ticked in Halo
      // needs an example, not an audit.
      const cap = why === 'automated' ? 500 : 5;
      if (bucket.sample.length < cap) bucket.sample.push(contact.name ?? `Halo ${contact.haloId}`);
      bucket.everyOne = why === 'automated';
      continue;
    }

    const current = byHaloId.get(contact.haloId);
    if (!current) {
      create.push(contact);
      continue;
    }

    const changes = changedFields(current, contact);
    if (changes.length === 0) {
      unchanged += 1;
      continue;
    }
    update.push({ ...contact, id: current.id, changes });
  }

  // Here and no longer in what Halo returned. Not deleted: a contact who
  // has gone is a fact worth keeping, and Halo's own filter may simply not
  // have returned them this time.
  const seen = new Set(contacts.map((c) => c.haloId));
  const missing = existing.filter(
    (row) => row.haloId != null && !seen.has(Number(row.haloId)),
  );

  return {
    create,
    update,
    unchanged,
    missing,
    // Two Halo records for the same address. Not merged, because Halo
    // genuinely has two and merging them here would invent a decision
    // nobody took. Reported, so somebody can go and fix Halo.
    duplicates: duplicateAddresses([...create, ...update]),
    nowExcluded,
    excluded: [...excluded.values()].sort((a, b) => b.count - a.count),
    // Counted exactly, because a sample that looks like the whole list is
    // the thing this product exists to avoid.
    counts: {
      fetched: contacts.length,
      create: create.length,
      update: update.length,
      unchanged,
      missing: missing.length,
      nowExcluded: nowExcluded.length,
      excluded: [...excluded.values()].reduce((n, row) => n + row.count, 0),
    },
  };
}

// The same address against more than one Halo record. A real import of
// 11,353 contacts turned up pairs: two Halo contacts, same name, same
// address, different ids. Both come in, because Halo has both and
// collapsing them here would be inventing a decision. The screen says so
// instead, and the fix is in Halo.
export function duplicateAddresses(contacts = []) {
  const byEmail = new Map();
  for (const contact of contacts) {
    if (!contact.email) continue;
    if (!byEmail.has(contact.email)) byEmail.set(contact.email, []);
    byEmail.get(contact.email).push(contact);
  }
  return [...byEmail.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([email, rows]) => ({
      email,
      count: rows.length,
      names: [...new Set(rows.map((r) => r.name))],
      haloIds: rows.map((r) => r.haloId),
    }))
    .sort((a, b) => b.count - a.count);
}

// What Halo would change about a contact already here. Only the fields the
// import owns: notes and anything typed in VersionFour are not in this list
// and are never compared, because they are not Halo's to disagree with.
const OWNED = [
  'name', 'firstName', 'lastName', 'jobTitle', 'email', 'phone', 'mobile',
  'isKeyContact', 'isServiceAccount', 'entraOid',
];

export function changedFields(current, next) {
  const changes = [];
  for (const field of OWNED) {
    const a = current[field] ?? null;
    const b = next[field] ?? null;
    if (typeof a === 'boolean' || typeof b === 'boolean') {
      if (Boolean(a) !== Boolean(b)) changes.push(field);
    } else if (String(a ?? '') !== String(b ?? '')) {
      changes.push(field);
    }
  }
  // Halo saying somebody has left is a change worth seeing on its own.
  if (Boolean(current.haloInactive) !== Boolean(next.inactive)) changes.push('haloInactive');
  return changes;
}

// One sentence for the run record and the screen.
export function describeImport(plan) {
  const c = plan.counts;
  const bits = [
    `${c.create} new`,
    `${c.update} changed`,
    `${c.unchanged} already right`,
  ];
  if (c.excluded) bits.push(`${c.excluded} left out`);
  if (c.missing) bits.push(`${c.missing} here and not in Halo`);
  return bits.join(', ');
}
