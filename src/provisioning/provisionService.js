// Furnishing a tenant from the catalogue.
//
// This replaces what migrations 010 to 034 did by hand for
// Lindentech. Those migrations are applied and append only, so they
// stay as they are; what changes is that a SECOND tenant no longer
// depends on them. See docs/MULTI_TENANT.md.
//
// Safe to run again: the ledger says what a tenant already has, and
// an item it has is skipped rather than repeated.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as catalogueStore from '../stores/catalogueStore.js';
import * as standardStore from '../stores/standardStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import * as planStore from '../stores/planStore.js';
import * as processStore from '../stores/processStore.js';
import * as tenantStore from '../stores/tenantStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as documentStore from '../stores/documentStore.js';
import { FILES, KINDS, itemsForSource, planProvision, validateCatalogue } from '../domain/catalogue.js';
import { bodyForStorage } from '../domain/documents.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CATALOGUE_DIR = path.join(HERE, '..', '..', 'catalogue');

let cached = null;

// Read once per process. On a deployment per tenant the catalogue
// ships with the build, so it cannot change under a running process
// and re-reading it every time would be work for nothing.
export function loadCatalogue({ dir = CATALOGUE_DIR, fresh = false } = {}) {
  if (cached && !fresh) return cached;

  const loaded = {};
  for (const kind of KINDS) {
    const file = path.join(dir, FILES[kind]);
    if (!fs.existsSync(file)) { loaded[kind] = []; continue; }
    loaded[kind] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  // A catalogue that is wrong fails here, where somebody can see it,
  // rather than halfway through furnishing a tenant.
  const problems = validateCatalogue(loaded);
  if (problems.length > 0) {
    throw new Error(`the catalogue is not valid: ${problems.join('; ')}`);
  }

  cached = loaded;
  return loaded;
}

// How each kind becomes a row. The only thing that knows the shape of
// a catalogue body, and it hands straight to the store that owns the
// table: nothing here writes SQL.
//
// `context` carries what earlier kinds created, because a standard
// names its technology domain by key and needs the id.
const APPLY = Object.freeze({
  technologyDomain: async (tenantId, item, context) => {
    const row = await standardStore.createDomain(tenantId, {
      key: item.key,
      name: item.body.name,
      description: item.body.description ?? null,
      position: item.body.position ?? 0,
    });
    context.domains.set(item.key, row.id);
    return row.id;
  },

  planGroup: async (tenantId, item) => {
    const row = await planStore.createPlanGroup(tenantId, {
      key: item.key,
      name: item.body.name,
      description: item.body.description ?? null,
      position: item.body.position ?? 0,
    });
    return row.id;
  },

  system: async (tenantId, item) => {
    const row = await accountabilityStore.createSystem(tenantId, {
      key: item.key,
      name: item.body.name,
      vendor: item.body.vendor ?? null,
      purpose: item.body.purpose ?? null,
      url: item.body.url ?? null,
      position: item.body.position ?? 0,
    });
    return row.id;
  },

  // A process template and its steps. Tenant level, so it needs no
  // client to hang on, which is why processes are a catalogue kind
  // before documents are: documents.client_id is NOT NULL by design,
  // and a catalogue document is about us rather than about a client.
  process: async (tenantId, item) => {
    const template = await processStore.createTemplate(tenantId, {
      key: item.key,
      name: item.body.name,
      summary: item.body.summary ?? null,
      category: item.body.category ?? 'general',
    });

    // Spaced by ten, the way the schema intends, so a tenant can put
    // a step of their own between two of Lindentech's without
    // renumbering anything.
    let position = 10;
    for (const step of item.body.steps ?? []) {
      await processStore.addTemplateStep(tenantId, template.id, {
        position,
        title: step.title,
        detail: step.detail ?? null,
        required: step.required !== false,
      });
      position += 10;
    }

    // A template nobody has published is not inherited by anybody,
    // and the catalogue says which of them Lindentech publishes.
    if (item.body.published !== false) {
      await processStore.updateTemplate(tenantId, template.id, template.version, { published: true })
        .catch(() => {});
    }

    return template.id;
  },

  // Knowledge about how we run this place, filed on our own company.
  //
  // Not on a client, because it is not about one. Until there was a
  // self row there was nowhere to put it, which is why this kind came
  // last: documents.client_id is NOT NULL, deliberately, because that
  // column is what access is checked against.
  //
  // source 'catalogue' rather than 'hand', because the system of
  // record is named on screen and nobody here wrote this. A tenant
  // editing their copy makes it theirs, and nothing overwrites it:
  // planProvision counts a newer version as outdated and applies
  // nothing.
  document: async (tenantId, item, context) => {
    if (!context.selfId) {
      throw new Error(`document ${item.key} has nowhere to go: this tenant has no company row`);
    }
    const row = await documentStore.create(tenantId, {
      clientId: context.selfId,
      domainId: item.body.domainKey ? context.domains.get(item.body.domainKey) ?? null : null,
      title: item.body.title,
      kind: item.body.kind ?? 'how-to',
      summary: item.body.summary ?? null,
      // Through the same normaliser the editor uses, so a catalogue
      // section has the key everything else expects. Without it the
      // Edit and Remove buttons on that section quietly do nothing.
      body: bodyForStorage({ sections: item.body.sections ?? [] }),
      source: 'catalogue',
      // Applies everywhere, which is what the catalogue is: how a
      // client is matched to an organisation is true at all of them.
      // It lands on the company row because every document needs one
      // client to check access against, and it is read from Knowledge
      // and shown on every client in a group of its own.
      scope: 'universal',
      status: item.body.status ?? 'current',
    }, null);
    return row.id;
  },

  standard: async (tenantId, item, context) => {
    const domainId = context.domains.get(item.body.domainKey);
    if (!domainId) {
      // validateCatalogue catches this before anything is written, so
      // reaching here means the domain was created and lost, which is
      // worth failing loudly for.
      throw new Error(`standard ${item.key} wants the domain ${item.body.domainKey}, which is not here`);
    }
    const row = await standardStore.createStandard(tenantId, {
      domainId,
      key: item.key,
      title: item.body.title,
      why: item.body.why ?? null,
      howToAssess: item.body.howToAssess ?? null,
      evidenceSystem: item.body.evidenceSystem ?? null,
      weight: item.body.weight ?? 3,
      satisfactoryDescriptor: item.body.satisfactoryDescriptor ?? null,
      needsAttentionDescriptor: item.body.needsAttentionDescriptor ?? null,
      atRiskDescriptor: item.body.atRiskDescriptor ?? null,
      autoSource: item.body.autoSource ?? null,
      position: item.body.position ?? 0,
      // A standard nobody has published is not assessed against, and
      // the catalogue says which of them Lindentech publishes.
      // createStandard publishes unless told not to.
      published: item.body.published !== false,
    });
    return row.id;
  },
});

// What a tenant already has, by catalogue key, so provisioning can
// tell "never given this" from "has it under that key already".
//
// This is what stops Lindentech being given a second copy of
// everything. It was furnished by migrations 010 to 034, which knew
// nothing about a ledger, so its ledger is empty while its standards
// are not. Adopting records what is already there instead of applying
// it again.
const EXISTING = Object.freeze({
  technologyDomain: (tenantId) => standardStore.listDomains(tenantId),
  planGroup: (tenantId) => planStore.listPlanGroups(tenantId),
  system: (tenantId) => accountabilityStore.listSystems(tenantId),
  standard: (tenantId) => standardStore.listStandards(tenantId),
  process: (tenantId) => processStore.listTemplates(tenantId),
});

// Catalogue items this tenant already has under a catalogue key,
// whatever the ledger says. Read only, so the Catalogue screen can
// show the true picture without writing anything to find it out.
async function existingByKey(tenantId, catalogue) {
  const found = [];

  for (const kind of KINDS) {
    const items = catalogue[kind] ?? [];
    if (items.length === 0) continue;

    // Documents cannot be found this way, and deliberately have no
    // entry above. They have no key column, and matching one by its
    // title would mean claiming a document somebody here wrote is
    // really the catalogue's.
    if (!EXISTING[kind]) continue;

    const rows = await EXISTING[kind](tenantId).catch(() => []);
    const byKey = new Map(rows.map((row) => [row.key, row.id]));

    for (const item of items) {
      const id = byKey.get(item.key);
      if (id) found.push({ kind, key: item.key, version: item.version ?? 1, id });
    }
  }

  return found;
}

async function adoptExisting(tenantId, catalogue, applied) {
  const have = new Set(applied.map((row) => `${row.kind}:${row.catalogueKey}`));
  const adopted = [];

  for (const row of await existingByKey(tenantId, catalogue)) {
    if (have.has(`${row.kind}:${row.key}`)) continue;
    // Recorded at the version it matches, which is a claim worth
    // being careful about: it says this row IS that item, not that
    // anybody checked the wording still matches.
    await catalogueStore.recordApplied(tenantId, {
      kind: row.kind, catalogueKey: row.key, version: row.version, subjectId: row.id,
    });
    adopted.push({ kind: row.kind, catalogueKey: row.key, version: row.version });
  }

  return adopted;
}

// Everything the domains of this tenant already are, so a standard
// applied later can find the domain applied earlier, and so a tenant
// part way through is not given a second copy of a domain it has.
async function contextFor(tenantId) {
  const [domains, self] = await Promise.all([
    standardStore.listDomains(tenantId).catch(() => []),
    clientStore.findSelf(tenantId).catch(() => null),
  ]);
  return {
    domains: new Map(domains.map((d) => [d.key, d.id])),
    // Where catalogue documents land. Null is possible, and the
    // document apply fails loudly on it rather than filing knowledge
    // about us against somebody's client.
    selfId: self?.id ?? null,
  };
}

// Furnish a tenant. Returns what it did rather than printing it, so
// the caller decides whether anybody is watching.
// Somewhere to document ourselves. Created before the catalogue,
// because documents and processes about us will hang off it.
//
// Named after the tenant, and renameable afterwards: it is the flag
// that says which row is us, not the name.
export async function ensureSelf(tenantId) {
  const existing = await clientStore.findSelf(tenantId);
  if (existing) return existing;
  const tenant = await tenantStore.findById(tenantId);
  return clientStore.createSelf(tenantId, { name: tenant?.name ?? 'Our company' });
}

// What the catalogue would bring, without bringing it.
//
// A screen that offers to furnish a tenant has to be able to say what
// it is about to do first. The counts here are the ones in the ledger
// plus what is already there under a catalogue key, because a tenant
// furnished before the ledger existed would otherwise be told that
// all of it is new.
const LABEL = Object.freeze({
  technologyDomain: (item) => item.body?.name,
  planGroup: (item) => item.body?.name,
  system: (item) => item.body?.name,
  standard: (item) => item.body?.title,
  process: (item) => item.body?.name,
  document: (item) => item.body?.title,
});

const KIND_NAME = Object.freeze({
  technologyDomain: 'Technology domain',
  planGroup: 'Plan group',
  system: 'System',
  standard: 'Standard',
  process: 'Process',
  document: 'Document',
});

function describe(item) {
  return {
    kind: item.kind,
    kindName: KIND_NAME[item.kind] ?? item.kind,
    key: item.key,
    name: LABEL[item.kind]?.(item) ?? item.key,
    requires: item.requires ?? null,
    version: item.version ?? 1,
    appliedVersion: item.appliedVersion ?? null,
  };
}

export async function survey(tenantId) {
  const catalogue = loadCatalogue();
  const [ledger, configured, existing] = await Promise.all([
    catalogueStore.listApplied(tenantId),
    connectorStore.listForDisplay(tenantId).catch(() => []),
    existingByKey(tenantId, catalogue),
  ]);

  const applied = [
    ...ledger,
    ...existing.map((row) => ({ kind: row.kind, catalogueKey: row.key, version: row.version })),
  ];
  const sources = configured.filter((c) => c.enabled !== false).map((c) => c.provider);
  const plan = planProvision({ catalogue, applied, sources });

  return {
    sources,
    here: plan.alreadyThere.length,
    toApply: plan.toApply.map(describe),
    waiting: plan.waiting.map(describe),
    outdated: plan.outdated.map(describe),
  };
}

export async function provision(tenantId, { log = null } = {}) {
  const catalogue = loadCatalogue();
  const self = await ensureSelf(tenantId);

  const [ledger, configured] = await Promise.all([
    catalogueStore.listApplied(tenantId),
    connectorStore.listForDisplay(tenantId).catch(() => []),
  ]);

  // Before deciding what is missing, find out what is already there
  // under a catalogue key. Without this, a tenant furnished before
  // the ledger existed gets a second copy of all of it.
  const adopted = await adoptExisting(tenantId, catalogue, ledger);
  const applied = [...ledger, ...adopted];

  const sources = configured.filter((c) => c.enabled !== false).map((c) => c.provider);
  const plan = planProvision({ catalogue, applied, sources });

  const context = await contextFor(tenantId);
  const detail = {
    self: self.name,
    applied: 0,
    adopted: adopted.length,
    skipped: plan.alreadyThere.length,
    waiting: plan.waiting.length,
    outdated: plan.outdated.length,
    failed: 0,
  };

  for (const item of plan.toApply) {
    try {
      const subjectId = await APPLY[item.kind](tenantId, item, context);
      await catalogueStore.recordApplied(tenantId, {
        kind: item.kind, catalogueKey: item.key, version: item.version ?? 1, subjectId,
      });
      detail.applied += 1;
    } catch (err) {
      // One item that will not apply is not a reason to leave the
      // rest of a tenant unfurnished. It is recorded as a failure and
      // the next run tries it again.
      detail.failed += 1;
      if (log) log.warn?.(`[provision] ${item.kind} ${item.key} failed: ${err.message}`);
    }
  }

  if (detail.applied > 0 || detail.adopted > 0 || applied.length === 0) {
    await tenantStore.markProvisioned(tenantId).catch(() => {});
  }

  if (log) {
    log.log?.(`[provision] ${detail.applied} applied, ${detail.adopted} already here and adopted, ${detail.skipped} already recorded, ${detail.waiting} waiting on a connector`);
  }

  return detail;
}

// What a newly connected integration brings with it, so the knowledge
// for setting up NinjaRMM is there before anybody goes looking for
// it. Called when a connector is saved for the first time.
export async function provisionForSource(tenantId, source, { log = null } = {}) {
  const catalogue = loadCatalogue();
  const applied = await catalogueStore.listApplied(tenantId);
  const items = itemsForSource({ catalogue, applied, source });
  if (items.length === 0) return { applied: 0 };

  // Knowledge that arrives with an integration is knowledge about us,
  // so it needs the company row to land on. A tenant connecting its
  // first integration before anything else still gets it.
  await ensureSelf(tenantId).catch(() => null);

  const context = await contextFor(tenantId);
  let n = 0;
  for (const item of items) {
    try {
      const subjectId = await APPLY[item.kind](tenantId, item, context);
      await catalogueStore.recordApplied(tenantId, {
        kind: item.kind, catalogueKey: item.key, version: item.version ?? 1, subjectId,
      });
      n += 1;
    } catch (err) {
      if (log) log.warn?.(`[provision] ${item.kind} ${item.key} failed: ${err.message}`);
    }
  }
  return { applied: n };
}
