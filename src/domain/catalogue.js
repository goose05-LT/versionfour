// What a tenant should be given, and what it already has. Pure: no
// database, no file system.
//
// Glyn, 26/11/2026: one deployment per tenant, with a global
// catalogue of standards, knowledge and processes that arrives when a
// tenant signs up and grows when it connects an integration.
//
// The catalogue itself is files in the repository. This decides what
// of it applies, which is the part worth testing without either.

// The order things go in, because later kinds reference earlier ones
// by key: a standard names its technology domain, and a domain that
// does not exist yet cannot be referenced.
export const KINDS = Object.freeze([
  'technologyDomain',
  'planGroup',
  'system',
  'standard',
  'process',
  // Last, because a document is filed under a technology domain and
  // the domain has to exist first. Documents land on the tenant's own
  // company, which is why this kind could not exist until there was
  // one: documents.client_id is NOT NULL on purpose.
  'document',
]);

// Which file each kind comes from. Named here so a kind that has no
// file is a mistake caught in one place.
export const FILES = Object.freeze({
  technologyDomain: 'technologyDomains.json',
  planGroup: 'planGroups.json',
  system: 'systems.json',
  standard: 'standards.json',
  process: 'processes.json',
  document: 'documents.json',
});

function key(kind, catalogueKey) {
  return `${kind}:${catalogueKey}`;
}

// catalogue  { technologyDomain: [{ key, version, requires?, body }], ... }
// applied    [{ kind, catalogueKey, version }]
// sources    the connector providers this tenant has configured
//
// Returns what to apply now, what is already there, and what the
// catalogue has moved on from.
export function planProvision({ catalogue = {}, applied = [], sources = [] } = {}) {
  const have = new Map(applied.map((row) => [key(row.kind, row.catalogueKey), row]));
  const configured = new Set(sources);

  const toApply = [];
  const alreadyThere = [];
  const outdated = [];
  // Items waiting on a connector nobody has set up. Counted rather
  // than hidden: "the NinjaRMM knowledge is not here" and "there is
  // no NinjaRMM knowledge" are different facts.
  const waiting = [];

  for (const kind of KINDS) {
    for (const item of catalogue[kind] ?? []) {
      const seen = have.get(key(kind, item.key));

      if (!seen) {
        // An item that waits for a connector does not arrive at
        // signup. This is how the NinjaRMM setup knowledge turns up
        // when, and only when, somebody connects NinjaRMM.
        if (item.requires && !configured.has(item.requires)) {
          waiting.push({ kind, ...item });
          continue;
        }
        toApply.push({ kind, ...item });
        continue;
      }

      if ((item.version ?? 1) > (seen.version ?? 1)) {
        // Never applied automatically. Hand written beats imported,
        // and a tenant may have edited their copy of this.
        outdated.push({ kind, ...item, appliedVersion: seen.version ?? 1 });
        continue;
      }

      alreadyThere.push({ kind, key: item.key });
    }
  }

  return { toApply, alreadyThere, outdated, waiting };
}

// Everything a newly connected source brings with it. Called when a
// connector is configured for the first time, so the knowledge for
// setting it up is there before anybody goes looking.
export function itemsForSource({ catalogue = {}, applied = [], source } = {}) {
  if (!source) return [];
  const have = new Set(applied.map((row) => key(row.kind, row.catalogueKey)));
  const out = [];
  for (const kind of KINDS) {
    for (const item of catalogue[kind] ?? []) {
      if (item.requires !== source) continue;
      if (have.has(key(kind, item.key))) continue;
      out.push({ kind, ...item });
    }
  }
  return out;
}

// A catalogue file that is wrong should fail where somebody can see
// it, not halfway through furnishing a tenant.
export function validateCatalogue(catalogue = {}) {
  const problems = [];
  const domains = new Set((catalogue.technologyDomain ?? []).map((d) => d.key));

  for (const kind of KINDS) {
    const items = catalogue[kind];
    if (items === undefined) continue;
    if (!Array.isArray(items)) {
      problems.push(`${kind} is not a list`);
      continue;
    }

    const keys = new Set();
    for (const item of items) {
      if (!item?.key) { problems.push(`${kind} has an item with no key`); continue; }
      if (keys.has(item.key)) problems.push(`${kind} has two items keyed ${item.key}`);
      keys.add(item.key);
      if (!item.body || typeof item.body !== 'object') {
        problems.push(`${kind} ${item.key} has no body`);
      }
      if (!Number.isInteger(item.version ?? 1)) {
        problems.push(`${kind} ${item.key} has a version that is not a whole number`);
      }
      // A standard naming a domain that is not in the catalogue would
      // fail at the insert, by which point half a tenant is furnished.
      // A process with no steps is a heading, not a process, and it
      // would be provisioned looking complete.
      if (kind === 'process' && !Array.isArray(item.body?.steps)) {
        problems.push('process ' + item.key + ' has no list of steps');
      }
      if (kind === 'standard' && item.body?.domainKey && !domains.has(item.body.domainKey)) {
        problems.push(`standard ${item.key} wants the technology domain ${item.body.domainKey}, which the catalogue does not have`);
      }
      // A document with no title has nothing to show in a list, and a
      // document with no sections is a title: it would be provisioned
      // looking like knowledge and open empty.
      if (kind === 'document') {
        if (!item.body?.title) problems.push(`document ${item.key} has no title`);
        if (!Array.isArray(item.body?.sections) || item.body.sections.length === 0) {
          problems.push(`document ${item.key} has no sections`);
        }
        if (item.body?.domainKey && !domains.has(item.body.domainKey)) {
          problems.push(`document ${item.key} wants the technology domain ${item.body.domainKey}, which the catalogue does not have`);
        }
      }
    }
  }

  return problems;
}
