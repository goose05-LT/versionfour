// What Huntress says about a client, shaped. Pure: no database, no
// network, so the rules that decide whether a screen may claim a client
// is protected are testable without either.
//
// Probed 25/11/2026, see docs/HUNTRESS.md. Two calls, two different
// facts:
//
//   GET /v1/organizations         counts for every organisation at once
//   GET /v1/organizations/{id}    which products are ACTIVE, and whether
//                                 the agents are still calling home
//
// Only the second says whether a product is on. The first says how many
// agents exist, which is not the same question and must never be used to
// answer it: an organisation with three agents left over from a trial is
// not an organisation running EDR.

// The products Huntress reports a per organisation usage figure for.
// Managed Email Security is deliberately absent: Huntress sells it and
// exposes it as a trial, an incident platform and an indicator type, but
// publishes no per organisation count, so there is nothing here that
// could honestly answer an Email Security row.
export const PRODUCTS = Object.freeze([
  {
    key: 'edr',
    name: 'Managed EDR',
    unit: 'agents',
    blurb: 'Endpoint detection and response, one agent per machine.',
  },
  {
    key: 'sat',
    name: 'Managed SAT',
    unit: 'learners',
    blurb: 'Security awareness training, one learner per person enrolled.',
  },
  {
    key: 'itdr',
    name: 'Managed ITDR',
    unit: 'identities',
    blurb: 'Identity threat detection and response, per identity provider tenant.',
  },
  {
    key: 'ispm',
    name: 'Identity Posture',
    unit: 'identities',
    blurb: 'Identity security posture management, per identity provider tenant.',
  },
  {
    key: 'siem',
    name: 'Managed SIEM',
    unit: 'log sources',
    blurb: 'Log collection and retention, per billable log source.',
  },
]);

export const PRODUCT_KEYS = Object.freeze(PRODUCTS.map((p) => p.key));

export function productFor(key) {
  return PRODUCTS.find((p) => p.key === String(key ?? '').trim()) ?? null;
}

// A count that is absent and a count that is zero are different facts, so
// this returns null rather than 0 for anything missing or unreadable.
function count(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function text(value) {
  const s = String(value ?? '').trim();
  return s === '' ? null : s;
}

// From GET /v1/organizations. Cheap, every organisation, no statement
// about which products are on.
export function summaryFrom(org = {}) {
  return {
    orgId: text(org.id),
    orgName: text(org.name),
    agentsCount: count(org.agents_count),
    satLearnerCount: count(org.sat_learner_count),
    billableIdentityCount: count(org.billable_identity_count),
    logSourcesCount: count(org.logs_sources_count),
  };
}

// The spec types actual_usages as a string and documents it with an
// object example. Both are handled rather than one being assumed.
function readUsage(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function sumIdentities(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  let total = null;
  for (const entry of entries) {
    const n = count(entry?.billable_identities_count);
    if (n === null) continue;
    total = (total ?? 0) + n;
  }
  return total;
}

// From GET /v1/organizations/{id}. The keys present in actual_usages are
// Huntress's own statement of the organisation's active products, so
// `products` is read from the keys rather than inferred from counts.
//
// Returns null when the payload carried no actual_usages at all, which
// means the call did not happen or did not answer. An organisation with
// no active products returns products: [], which is a different thing.
export function usageFrom(org = {}) {
  const usage = readUsage(org.actual_usages);
  if (usage === null) return null;

  const products = PRODUCT_KEYS.filter((key) => {
    const value = usage[key];
    if (value === null || value === undefined) return false;
    // An empty array is Huntress listing no tenants for a per tenant
    // product, which is not an active product.
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });

  const edr = usage.edr ?? {};
  const siem = usage.siem ?? {};

  return {
    products,
    counts: {
      edr: count(edr.billable_agents_count),
      sat: count(usage.sat?.learners_count),
      itdr: sumIdentities(usage.itdr),
      ispm: sumIdentities(usage.ispm),
      siem: count(siem.billable_log_sources_count),
    },
    health: {
      unresponsiveAgents: count(edr.unresponsive_agents_count),
      outdatedAgents: count(edr.outdated_agents_count),
      isolatedAgents: count(edr.isolated_agents_count),
    },
    // Kept whole for the jsonb body, so a field added by Huntress later
    // is already stored rather than needing a migration to notice.
    raw: usage,
  };
}

// --- what a Security row may claim ---------------------------------------
//
// Six states, and they are six different facts. The one that matters is
// the difference between "Huntress says they are not running this" and
// "nobody has asked Huntress", because the first is a finding to act on
// and the second is our own gap.

export const STATES = Object.freeze([
  'active', 'inactive', 'pending', 'notSynced', 'notJoined', 'notMapped',
]);

const SENTENCE = Object.freeze({
  active: 'Huntress reports this product active for the client.',
  inactive: 'Huntress reports the client active products, and this is not one of them.',
  pending: 'Only the quick read has run. It carries a count but not whether the product is on.',
  notSynced: 'The client is joined to Huntress, but nothing has been read yet.',
  notJoined: 'No Huntress organisation is joined to this client, so Huntress cannot be asked about them.',
  // Deliberately names no vendor. This state is reached by every row
  // nothing is mapped to, and most of them are rows Huntress could
  // never answer: Domain Authentication is EasyDMARC's, Password
  // Management is somebody else's again. Saying "no Huntress product"
  // on those would point whoever reads it at the wrong screen.
  notMapped: 'Nobody has said what answers this.',
});

export function sentenceFor(state) {
  return SENTENCE[state] ?? null;
}

// feature    the plan feature row, used only for its id
// sourceKey  what feature_sources says answers it, or null
// coverage   the huntress_coverage row for this client, or null
// linked     whether a client_links row joins this client to Huntress
export function coverageFor({ sourceKey = null, coverage = null, linked = false } = {}) {
  const key = text(sourceKey);
  if (key === null) {
    return { state: 'notMapped', sourceKey: null, count: null, health: null, asOf: null };
  }

  const product = productFor(key);

  if (!linked) {
    return { state: 'notJoined', sourceKey: key, product, count: null, health: null, asOf: null };
  }
  if (!coverage) {
    return { state: 'notSynced', sourceKey: key, product, count: null, health: null, asOf: null };
  }

  const summaryCount = {
    edr: coverage.agentsCount ?? null,
    sat: coverage.satLearnerCount ?? null,
    itdr: coverage.billableIdentityCount ?? null,
    ispm: coverage.billableIdentityCount ?? null,
    siem: coverage.logSourcesCount ?? null,
  }[key] ?? null;

  // products NULL means the per organisation call has not run. The
  // summary count is real and is shown, but the screen is told it does
  // not yet know whether the product is on.
  if (!Array.isArray(coverage.products)) {
    return {
      state: 'pending',
      sourceKey: key,
      product,
      count: summaryCount,
      health: null,
      asOf: coverage.summaryFetchedAt ?? null,
    };
  }

  const active = coverage.products.includes(key);
  const usage = coverage.usage ?? {};
  const detailCount = usage.counts?.[key] ?? null;

  return {
    state: active ? 'active' : 'inactive',
    sourceKey: key,
    product,
    count: active ? (detailCount ?? summaryCount) : null,
    // Only EDR reports health, and only when it is active. An inactive
    // product with zero unresponsive agents would read as healthy.
    health: active && key === 'edr' ? (usage.health ?? null) : null,
    asOf: coverage.usageFetchedAt ?? coverage.summaryFetchedAt ?? null,
  };
}

// How old a reading is, in whole days, or null when there is no reading.
// "Not synced is not up to date": the screen states the age rather than
// deciding on the reader's behalf that it is fine.
export function ageInDays(asOf, now = new Date()) {
  if (!asOf) return null;
  const then = asOf instanceof Date ? asOf : new Date(asOf);
  if (Number.isNaN(then.getTime())) return null;
  const ms = now.getTime() - then.getTime();
  if (ms < 0) return 0;
  return Math.floor(ms / 86_400_000);
}
