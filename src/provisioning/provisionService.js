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
import { FILES, KINDS, itemsForSource, planProvision, validateCatalogue } from '../domain/catalogue.js';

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

async function adoptExisting(tenantId, catalogue, applied) {
  const have = new Set(applied.map((row) => `${row.kind}:${row.catalogueKey}`));
  const adopted = [];

  for (const kind of KINDS) {
    const items = catalogue[kind] ?? [];
    if (items.length === 0) continue;

    const rows = await EXISTING[kind](tenantId).catch(() => []);
    const byKey = new Map(rows.map((row) => [row.key, row.id]));

    for (const item of items) {
      if (have.has(`${kind}:${item.key}`)) continue;
      const id = byKey.get(item.key);
      if (!id) continue;
      // Recorded at the version it matches, which is a claim worth
      // being careful about: it says this row IS that item, not that
      // anybody checked the wording still matches.
      await catalogueStore.recordApplied(tenantId, {
        kind, catalogueKey: item.key, version: item.version ?? 1, subjectId: id,
      });
      adopted.push({ kind, catalogueKey: item.key, version: item.version ?? 1 });
    }
  }

  return adopted;
}

// Everything the domains of this tenant already are, so a standard
// applied later can find the domain applied earlier, and so a tenant
// part way through is not given a second copy of a domain it has.
async function contextFor(tenantId) {
  const domains = await standardStore.listDomains(tenantId).catch(() => []);
  return { domains: new Map(domains.map((d) => [d.key, d.id])) };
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
