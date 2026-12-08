// What EasyDMARC says about a client's sending domains, shaped. Pure:
// no database, no network.
//
// Probed 25/11/2026, see docs/EASYDMARC.md. The source was one call,
// POST /v1/domains/overview, returning a row per domain.
//
// 08/12/2026: that call has never once succeeded. Ten request shapes
// were tried against the live credential and every one came back 422
// with the bare phrase "Unprocessable Entity", while GET /v1/domains
// for the same organisation answered immediately. So the source is now
// the plain domain list, and this module reads both row shapes: the
// overview answers in snake case and the list answers in camel.
//
// What the list does not carry is volume, the SPF and DKIM pass rates
// and the DMARC compliance percentage. Those come back null, which is
// the honest answer. A nil percentage would say the client's mail
// fails, and that is a different and much worse claim than not knowing.
//
// Two distinctions carry the whole module and neither is optional.
//
//   sending vs parked   a parked domain at p=reject is correct and
//                       expected and says nothing about whether the
//                       client is protected when they send
//   missing vs none     missing is no DMARC record at all; none is a
//                       record that exists and is set to monitor.
//                       Nobody having started and somebody having
//                       started and stopped are different problems
//
// And a third that is about the vendor rather than the data: the
// published envelope is { data, meta } in the OpenAPI document and
// { items, page, pageSize, total } in the getting started guide. Both
// are read, because only one of them can be right and the docs do not
// say which.

export const SOURCE = 'easydmarc';

// EasyDMARC reports one thing VersionFour has a plan feature for, so
// the catalogue has one entry. It has the same shape as the Huntress
// one so a single mapping screen can draw both.
export const PRODUCTS = Object.freeze([
  {
    key: 'dmarc',
    name: 'Domain authentication',
    unit: 'sending domains at enforcement',
    blurb: 'SPF, DKIM and DMARC on the domains the client sends from.',
  },
]);

export const PRODUCT_KEYS = Object.freeze(PRODUCTS.map((p) => p.key));

export function productFor(key) {
  return PRODUCTS.find((p) => p.key === String(key ?? '').trim()) ?? null;
}

// A policy that actually stops somebody sending as the client. p=none
// is monitoring: it asks for reports and tells no receiver to do
// anything, so it is not enforcement and must not be counted as it.
const ENFORCING = Object.freeze(['reject', 'quarantine']);

function count(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function text(value) {
  const s = String(value ?? '').trim();
  return s === '' ? null : s;
}

function rate(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

// The two published envelopes, and a bare array in case a future
// version drops the wrapper. Returns [] rather than throwing: a sync
// that falls over because a vendor renamed a key is a sync that takes
// a client's documentation down with it.
// Split a flat list of raw domain rows by the group they are filed
// under. One read of an organisation covers every client in it, so the
// splitting happens here rather than in a call per client.
//
// Keyed on EVERY name the row gives for its group: the id where there
// is one, and the name. The overview call returned only a name; the
// domain list returns both, and EasyDMARC's own examples disagree about
// which of the two `domainGroup` holds. Filing the row under each means
// a caller holding either can find it, and a group that genuinely has
// no domains still has no key, so "nothing came back" and "nothing is
// filed here" stay different answers.
//
// Rows with no group at all are collected under null, where they can be
// shown rather than silently attributed.
export function groupKeys(row = {}) {
  const keys = [
    text(row?.domainGroupId),
    text(row?.domain_group_id),
    text(row?.domainGroup),
    text(row?.domain_group),
  ].filter((k) => k !== null);
  return [...new Set(keys)];
}

export function groupRows(rows = []) {
  const byGroup = new Map();
  for (const row of rows) {
    const keys = groupKeys(row);
    for (const key of keys.length > 0 ? keys : [null]) {
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(row);
    }
  }
  return byGroup;
}

export function rowsFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.items)) return payload.items;
  return [];
}

export function totalFrom(payload) {
  if (!payload || typeof payload !== 'object') return null;
  return count(payload.meta?.total) ?? count(payload.total);
}

// One domain, as the screen needs it.
export function domainFrom(raw = {}) {
  const policy = text(raw.policy) ?? 'missing';
  const type = text(raw.type) ?? null;
  // The group id, where the row carries one. The domain list does; the
  // overview did not.
  const groupId = text(raw.domainGroupId) ?? text(raw.domain_group_id);
  // And the name, which is the only thing the overview gave. When the
  // row names the group once and that once is the id, the id is what
  // there is, and pretending to a name would invent one.
  const groupName = text(raw.domain_group) ?? text(raw.domainGroup);
  return {
    domain: text(raw.domain),
    // sending or parked. Null when EasyDMARC did not say, which is not
    // the same as parked and is not counted as either.
    type,
    // Which domain group EasyDMARC files it under, by name. This is
    // what says the domain belongs to a client, so it is kept rather
    // than dropped on the way through: CORE LITHIUM holds
    // coreexploration.com.au, and nothing about the domain name says
    // whose it is.
    group: groupName,
    groupId,
    policy,
    enforcing: type === 'sending' && ENFORCING.includes(policy),
    verified: raw.domain_verified === true || raw.domainVerified === true,
    // Everything below here is in the overview answer and not in the
    // domain list. Null means EasyDMARC was not asked, or asked and
    // would not say. It never means zero.
    spf: text(raw.spf),
    dkim: text(raw.dkim),
    dmarc: text(raw.dmarc),
    volume: count(raw.volume),
    spfPassRate: rate(raw.spf_pass_rate),
    dkimPassRate: rate(raw.dkim_pass_rate),
    compliance: rate(raw.dmarc_compliance?.overall_compliance),
  };
}

// The whole reading for one organisation.
//
// `window` is carried through rather than inferred. A compliance
// percentage with no dates on it is a number nobody can check, and the
// call that produced it took startDate and endDate.
export function readingFrom(payload, { window = null } = {}) {
  const domains = rowsFrom(payload).map(domainFrom);
  const sending = domains.filter((d) => d.type === 'sending');

  const of = (policy) => sending.filter((d) => d.policy === policy).length;

  // EasyDMARC's own figure where it gives one, averaged over the
  // sending domains that reported one. Never invented: null when
  // nothing reported.
  const reported = sending.map((d) => d.compliance).filter((v) => v !== null);
  const overallCompliance = reported.length > 0
    ? Math.round((reported.reduce((a, b) => a + b, 0) / reported.length) * 100) / 100
    : null;

  return {
    domainsTotal: domains.length,
    sendingTotal: sending.length,
    parkedTotal: domains.filter((d) => d.type === 'parked').length,
    rejectCount: of('reject'),
    quarantineCount: of('quarantine'),
    noneCount: of('none'),
    missingCount: of('missing'),
    // Only the simple domain list documents `invalid`; the overview
    // enum does not. Counted anyway, because a record that exists and
    // does not parse is its own problem and should not quietly land in
    // one of the others.
    invalidCount: of('invalid'),
    overallCompliance,
    windowStart: window?.start ?? null,
    windowEnd: window?.end ?? null,
    domains,
  };
}

// --- what a Security row may claim ---------------------------------------

const SENTENCE = Object.freeze({
  active: 'Every domain the client sends from is at quarantine or reject.',
  partial: 'Some of the domains the client sends from are at quarantine or reject, and some are not.',
  inactive: 'None of the domains the client sends from is at quarantine or reject.',
  notSynced: 'The client is joined to EasyDMARC, but nothing has been read yet.',
  notJoined: 'No EasyDMARC organisation is joined to this client, so EasyDMARC cannot be asked about them.',
  notMapped: 'Nobody has said what answers this.',
});

export function sentenceFor(state) {
  return SENTENCE[state] ?? null;
}

// reading   the domain_authentication row for this client, or null
// linked    whether a client_links row joins this client to EasyDMARC
//
// `partial` exists here and not in the Huntress module because the
// question is different. A Huntress product is on or off for an
// organisation. Domain authentication is on or off per domain, and
// three of a client's four sending domains being at reject is neither
// protected nor unprotected. Rendering it as either would be a lie,
// and it is the state somebody actually has to act on.
export function coverageFor({ sourceKey = null, reading = null, linked = false } = {}) {
  const key = text(sourceKey);
  const base = { sourceKey: key, product: productFor(key), count: null, detail: null, asOf: null };

  if (key === null) return { ...base, state: 'notMapped', product: null };
  if (!linked) return { ...base, state: 'notJoined' };
  if (!reading) return { ...base, state: 'notSynced' };

  const sending = reading.sendingTotal ?? null;
  const enforcing = (reading.rejectCount ?? 0) + (reading.quarantineCount ?? 0);
  const asOf = reading.fetchedAt ?? null;

  // An organisation with no sending domains in it. Not protection, and
  // not a reading failure either: a real thing to go and look at.
  if (sending === null || sending === 0) {
    return {
      ...base,
      state: 'inactive',
      count: 0,
      detail: sending === 0
        ? 'EasyDMARC has no sending domains for this organisation.'
        : null,
      asOf,
    };
  }

  const state = enforcing === 0 ? 'inactive' : (enforcing < sending ? 'partial' : 'active');

  return {
    ...base,
    state,
    count: enforcing,
    detail: `${enforcing} of ${sending} sending ${sending === 1 ? 'domain' : 'domains'} at enforcement`,
    compliance: reading.overallCompliance ?? null,
    // Carried so the screen can say what the percentage was measured
    // over. Shown without them it is a number nobody can check.
    window: reading.windowStart && reading.windowEnd
      ? { start: reading.windowStart, end: reading.windowEnd }
      : null,
    asOf,
  };
}
