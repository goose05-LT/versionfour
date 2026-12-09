// Orchestrates the Halo connector, the pure filter and the client store.
//
// The preview is the point. Show what would change, let a person look at it,
// then apply. Runway's nightly sync exposed a real data-loss bug within
// sixty seconds of going live after a preview screen said nothing would
// change, so the preview has to be honest about what it does not know.

import { getHaloConnector } from '../connectors/index.js';
import { topLevelsFromClients, withCounts } from '../connectors/halo/haloConnector.js';
import * as clientStore from '../stores/clientStore.js';
import * as userStore from '../stores/userStore.js';
import * as siteStore from '../stores/siteStore.js';
import * as syncRunStore from '../stores/syncRunStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import { planSiteImport, siteIdsNeedingDetail, formatAddress } from '../domain/siteImport.js';
import {
  DEFAULT_FILTER,
  excludedSummary,
  normaliseFilter,
  normaliseHaloClient,
  planImport,
} from '../domain/clientImport.js';
import { Actions } from '../audit/auditService.js';

// How many example rows of each bucket travel to the browser. The counts are
// exact; the lists are a sample and the screen says so.
const SAMPLE = 100;

// Kept here rather than imported from the scheduler, which imports this
// module. One string, one direction of dependency.
export const SYNC_KIND = 'client_import';

export async function getFilter(tenantId) {
  const row = await settingsStore.get(tenantId, settingsStore.Keys.CLIENT_IMPORT);
  return {
    filter: normaliseFilter(row?.value ?? DEFAULT_FILTER),
    version: row?.version ?? null,
    // Absent is not empty: never saved and saved-as-the-default are
    // different facts, and the screen shows which.
    isDefault: !row,
  };
}

export async function saveFilter(tenantId, filter, { version = null } = {}) {
  const cleaned = normaliseFilter(filter);
  if (cleaned.topLevelIds.length === 0) {
    const err = new Error('Choose at least one top level, or the import would bring in nothing');
    err.status = 400;
    throw err;
  }
  const row = await settingsStore.put(tenantId, settingsStore.Keys.CLIENT_IMPORT, cleaned, { version });
  return { filter: cleaned, version: row.version, isDefault: false };
}

function sample(rows, shape) {
  return rows.slice(0, SAMPLE).map(shape);
}

const asCreate = (row) => ({
  haloId: row.client.haloId,
  name: row.client.name,
  topLevelName: row.client.topLevelName,
  customerTypeName: row.client.customerTypeName,
  status: row.status,
  isVip: row.client.isVip,
  itglueId: row.client.itglueId,
});

const asUpdate = (row) => ({
  haloId: row.client.haloId,
  name: row.client.name,
  topLevelName: row.client.topLevelName,
  status: row.status,
  changes: row.changes,
});

const asExcluded = (row) => ({
  haloId: row.client?.haloId ?? null,
  name: row.client?.name ?? null,
  topLevelId: row.client?.topLevelId ?? null,
  reason: row.reason,
});

const asMissing = (row) => ({
  id: row.current.id,
  haloId: row.current.haloId,
  name: row.current.name,
  status: row.current.status,
  reason: row.reason,
});

const asBlocked = (row) => ({
  haloId: row.client.haloId,
  name: row.client.name,
  changes: row.changes,
  reason: row.reason,
});

// Fetches from Halo and works out what would change. Writes nothing.
export async function buildPlan(tenantId, { filter = null, withSiteDetail = true } = {}) {
  const settings = filter ? { filter: normaliseFilter(filter) } : await getFilter(tenantId);
  const connector = await getHaloConnector(tenantId);

  let fetched;
  const pages = [];
  try {
    fetched = await connector.listClients({
      // What was fetched and how many, never what came back.
      onPage: (p) => pages.push({ pageNo: p.pageNo, received: p.received }),
    });
  } catch (err) {
    await connectorStore.recordTest(tenantId, 'psa', 'halo', {
      ok: false,
      detail: err.message,
    }).catch(() => {});
    throw err;
  }

  await connectorStore.recordTest(tenantId, 'psa', 'halo', {
    ok: true,
    detail: `fetched ${fetched.clients.length} of ${fetched.total} clients`,
  }).catch(() => {});

  const [customerTypes, relationships] = await Promise.all([
    connector.listLookup(33).catch(() => []),
    connector.listLookup(89).catch(() => []),
  ]);

  // Sites follow clients: there is no second filter, so a site is in when
  // its client is. Fetched here so the preview covers both in one run.
  let fetchedSites = { sites: [], total: 0 };
  try {
    fetchedSites = await connector.listSites();
  } catch (err) {
    // Best effort: a sites failure must not take the client import down.
    fetchedSites = { sites: [], total: 0, error: err.message };
  }

  // Two lists, because they answer two questions. `existing` is what the
  // client plan may create, rename or report missing, and our own company
  // is not in it. `pullable` is what records may be attached to, and our
  // own company is in that one once it is linked.
  const existing = await clientStore.listForImport(tenantId);
  const pullable = await clientStore.listForPull(tenantId);
  const self = pullable.find((row) => row.isSelf) ?? null;

  const plan = planImport(fetched.clients, existing, settings.filter, {
    customerTypes,
    relationships,
    // So the record that is us is excluded saying so, rather than
    // offered as a client we have not imported yet.
    selfHaloId: self?.haloId ?? null,
  });

  // Which clients the site plan may attach to: the ones that already exist
  // plus the ones this run would create. Keyed by Halo id, because that is
  // what a site record carries.
  const clientsByHaloId = new Map();
  for (const row of pullable) {
    if (row.haloId !== null && row.haloId !== undefined) {
      clientsByHaloId.set(row.haloId, { id: row.id, name: row.name, existing: true });
    }
  }
  for (const row of [...plan.create, ...plan.update, ...plan.unchanged]) {
    const haloId = row.client.haloId;
    if (!clientsByHaloId.has(haloId)) {
      // Created by this run, so it has no id yet. The apply resolves it
      // after the clients land.
      clientsByHaloId.set(haloId, { id: null, name: row.client.name, existing: false });
    }
  }

  const detailIds = siteIdsNeedingDetail(fetchedSites.sites, clientsByHaloId);
  let details = new Map();
  let detailFailures = [];
  if (withSiteDetail && detailIds.length > 0) {
    const result = await connector.getSiteDetails(detailIds);
    details = result.details;
    detailFailures = result.failed;
  }

  const existingSites = await siteStore.listForImport(tenantId);
  const sitePlan = planSiteImport(fetchedSites.sites, existingSites, clientsByHaloId, details);

  return {
    plan,
    sitePlan,
    settings,
    fetched,
    fetchedSites,
    clientsByHaloId,
    detailIds,
    detailFetched: details.size,
    detailFailures,
    pages,
    lookups: { customerTypes, relationships },
  };
}

export function presentPlan({ plan, settings, fetched, lookups, sitePlan, fetchedSites, detailIds, detailFetched, detailFailures }) {
  return {
    // Derived from the clients this run already fetched, so the filter
    // editor can refresh without a second sweep of 1,501 records.
    topLevels: topLevelsFromClients(fetched.clients),
    customerTypes: withCounts(lookups?.customerTypes ?? [], fetched.clients, (c) => [c.customertype]),
    relationships: withCounts(lookups?.relationships ?? [], fetched.clients, (c) => (c.customer_relationship ?? []).map((r) => r.id)),
    filter: plan.filter,
    filterIsDefault: settings.isDefault ?? false,
    filterVersion: settings.version ?? null,
    haloTotal: fetched.total,
    counts: plan.counts,
    sampleSize: SAMPLE,
    truncated: {
      create: plan.create.length > SAMPLE,
      update: plan.update.length > SAMPLE,
      excluded: plan.excluded.length > SAMPLE,
    },
    create: sample(plan.create, asCreate),
    update: sample(plan.update, asUpdate),
    excluded: sample(plan.excluded, asExcluded),
    excludedSummary: excludedSummary(plan),
    missing: plan.missing.map(asMissing),
    blocked: plan.blocked.map(asBlocked),
    sites: presentSites({ sitePlan, fetchedSites, detailIds, detailFetched, detailFailures }),
  };
}

// Sites travel alongside the client plan, with their own counts, because a
// run that reports only clients hides half of what it did.
export function presentSites(built) {
  const { sitePlan, fetchedSites, detailIds, detailFetched, detailFailures } = built;
  return {
    haloTotal: fetchedSites.total,
    fetchError: fetchedSites.error ?? null,
    counts: sitePlan.counts,
    // Absent is not empty: a site with no detail has no address because
    // nobody asked, and the screen must be able to say which.
    detail: {
      needed: detailIds.length,
      fetched: detailFetched,
      failed: detailFailures.length,
    },
    create: sitePlan.create.slice(0, SAMPLE).map((row) => ({
      haloId: row.site.haloId,
      name: row.site.name,
      clientName: row.site.clientName,
      status: row.status,
      address: formatAddress(row.site.address),
      ninjaId: row.site.ninjaId,
    })),
    update: sitePlan.update.slice(0, SAMPLE).map((row) => ({
      haloId: row.site.haloId,
      name: row.site.name,
      clientName: row.site.clientName,
      changes: row.changes,
    })),
    truncated: {
      create: sitePlan.create.length > SAMPLE,
      update: sitePlan.update.length > SAMPLE,
    },
    missing: sitePlan.missing.map((row) => ({
      id: row.current.id, name: row.current.name, reason: row.reason,
    })),
    blocked: sitePlan.blocked.map((row) => ({
      name: row.site.name, reason: row.reason,
    })),
  };
}

export async function preview(req, tenantId, { filter = null } = {}) {
  const built = await buildPlan(tenantId, { filter });
  await req.audit({
    tenantId,
    action: Actions.CLIENT_IMPORT_PREVIEW,
    outcome: 'ok',
    objectType: 'client_import',
    detail: { ...built.plan.counts, haloTotal: built.fetched.total },
  });
  return presentPlan(built);
}

// Re-fetches and re-plans rather than trusting anything the browser sends
// back. A preview the user looked at five minutes ago is not authority to
// write, and Halo may have changed since.
// Every run writes a row, including the failures, and this is the only
// place an import is applied, so that holds however the run was started.
//
// It did not hold before: the Apply button went straight through here while
// only the scheduler and the Run now button recorded anything, so the first
// production import left no row at all. Two ways to do the same thing is
// how a rule like that quietly stops being true.
export async function apply(req, tenantId, { filter = null, runRow = null, actorUserId = null } = {}) {
  const ownRun = runRow === null;
  const run = runRow ?? await syncRunStore.startManualRun(tenantId, SYNC_KIND, actorUserId);
  const startedAt = Date.now();

  try {
    const result = await applyInner(req, tenantId, { filter });
    await syncRunStore.finish(run.id, {
      outcome: 'ok',
      detail: {
        clientsCreated: result.applied.created,
        clientsUpdated: result.applied.updated,
        sitesCreated: result.applied.sitesCreated,
        sitesUpdated: result.applied.sitesUpdated,
        clientsExcluded: result.counts.excluded,
        notTouched: result.applied.notTouched,
        tookMs: Date.now() - startedAt,
      },
    }).catch(() => {});
    return { ...result, runId: run.id };
  } catch (err) {
    // The row is the only witness, and a failure is exactly when it matters.
    await syncRunStore.finish(run.id, {
      outcome: 'error',
      detail: { tookMs: Date.now() - startedAt },
      error: err.message,
    }).catch(() => {});
    if (ownRun) {
      await req.audit({
        tenantId,
        action: Actions.SYNC_FAILED,
        outcome: 'error',
        objectType: 'sync_run',
        objectId: run.id,
        detail: { reason: err.message, trigger: 'manual' },
      }).catch(() => {});
    }
    throw err;
  }
}

async function applyInner(req, tenantId, { filter = null } = {}) {
  const built = await buildPlan(tenantId, { filter });
  const { plan, sitePlan } = built;

  const applied = await clientStore.applyImportPlan(tenantId, plan);

  // Clients land first, then the sites are re-pointed at the ids those
  // inserts actually produced. A site planned against a client that was
  // only going to be created has no id until this moment.
  const nowByHaloId = new Map(
    (await clientStore.listForPull(tenantId))
      .filter((c) => c.haloId !== null && c.haloId !== undefined)
      .map((c) => [c.haloId, c]),
  );

  const resolve = (row) => {
    const owner = nowByHaloId.get(row.site.haloClientId);
    return owner ? { ...row, site: { ...row.site, clientId: owner.id } } : null;
  };

  const resolvedSitePlan = {
    ...sitePlan,
    create: sitePlan.create.map(resolve).filter(Boolean),
    update: sitePlan.update.map(resolve).filter(Boolean),
  };
  // A site whose client did not land after all is not written. It shows up
  // on the next preview rather than being attached to the wrong client.
  const orphaned = (sitePlan.create.length + sitePlan.update.length)
    - (resolvedSitePlan.create.length + resolvedSitePlan.update.length);

  const sitesApplied = await siteStore.applyImportPlan(tenantId, resolvedSitePlan);

  // Who Halo says the account manager is, written after the clients land
  // so a client created by this very run gets one too.
  //
  // Its own step rather than a field on the import plan, because it obeys
  // a different rule: the plan's fields are the import's to own, and this
  // one is not. What Halo says is always recorded; it only becomes the
  // live answer while nobody here has typed one. See
  // clientStore.setHaloAccountManagers.
  const accountManagers = await applyAccountManagers(tenantId, built.fetched.clients, nowByHaloId);

  await req.audit({
    tenantId,
    action: Actions.CLIENT_IMPORT_APPLIED,
    outcome: 'ok',
    objectType: 'client_import',
    detail: {
      ...plan.counts,
      created: applied.created,
      updated: applied.updated,
      haloTotal: built.fetched.total,
      // The whole filter, so the trail can answer what this run actually
      // imported rather than only how much of it.
      topLevelIds: plan.filter.topLevelIds,
      customerTypeIds: plan.filter.customerTypeIds,
      relationshipIds: plan.filter.relationshipIds,
      includeInactive: plan.filter.includeInactive,
      includeStopped: plan.filter.includeStopped,
      sitesFetched: built.fetchedSites.total,
      sitesCreated: sitesApplied.created,
      sitesUpdated: sitesApplied.updated,
      sitesWithDetail: built.detailFetched,
      siteDetailFailures: built.detailFailures.length,
      sitesOrphaned: orphaned,
      accountManagersSeen: accountManagers.seen,
      accountManagersAdopted: accountManagers.adopted,
      accountManagersConflicting: accountManagers.conflicts,
      accountManagersUnmatchedAgents: accountManagers.unmatchedAgents,
    },
  });

  return {
    ...presentPlan(built),
    applied: {
      created: applied.created,
      updated: applied.updated,
      sitesCreated: sitesApplied.created,
      sitesUpdated: sitesApplied.updated,
      syncedAt: applied.syncedAt,
      accountManagers,
      // Said plainly, because a run that reports only creates and updates
      // reads as though these were handled.
      notTouched: {
        missing: plan.counts.missing,
        blocked: plan.counts.blocked,
        sitesMissing: sitePlan.counts.missing,
        sitesBlocked: sitePlan.counts.blocked,
        sitesOrphaned: orphaned,
      },
    },
  };
}

export async function listFilterOptions(tenantId) {
  const connector = await getHaloConnector(tenantId);
  return connector.listFilterOptions();
}

// Test connection used to live here, Halo shaped, and so every other
// connector answered 404. It is in connectors/connectorTestService.js now,
// where the catalogue decides rather than a provider name in an if.

// --- who Halo says looks after each client ----------------------------------
//
// Halo's accountmanagertech is an agent id. Our users carry the same id
// from the agents import, so this is an exact join and never a name match:
// two people called Chris is the normal case at an MSP and a name match
// would file half the client list under the wrong one.
//
// Three things can be absent and they are three different facts, so none
// of them is treated as "nobody":
//
//   Halo named no account manager      the client is left alone entirely
//   Halo named an agent we have no
//     user for                          counted and reported, not written
//   Somebody here typed one             Halo's answer is recorded beside
//                                       it and the typed one still wins
export async function applyAccountManagers(tenantId, haloClients = [], clientsByHaloId = new Map()) {
  const byAgentId = await userStore.byHaloAgentId(tenantId);

  const pairs = [];
  let unmatchedAgents = 0;
  const unmatched = new Set();

  for (const raw of haloClients) {
    const client = normaliseHaloClient(raw);
    if (!client?.accountManagerAgentId) continue;
    const ours = clientsByHaloId.get(client.haloId);
    if (!ours) continue;

    const userId = byAgentId.get(client.accountManagerAgentId);
    if (!userId) {
      unmatchedAgents += 1;
      unmatched.add(client.accountManagerAgentId);
      continue;
    }
    pairs.push({ clientId: ours.id, userId });
  }

  const written = await clientStore.setHaloAccountManagers(tenantId, pairs);
  return { ...written, unmatchedAgents, unmatchedAgentIds: [...unmatched] };
}
