// Orchestrates the Halo connector, the pure filter and the client store.
//
// The preview is the point. Show what would change, let a person look at it,
// then apply. Runway's nightly sync exposed a real data-loss bug within
// sixty seconds of going live after a preview screen said nothing would
// change, so the preview has to be honest about what it does not know.

import { getHaloConnector } from '../connectors/index.js';
import { topLevelsFromClients, withCounts } from '../connectors/halo/haloConnector.js';
import * as clientStore from '../stores/clientStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import {
  DEFAULT_FILTER,
  excludedSummary,
  normaliseFilter,
  planImport,
} from '../domain/clientImport.js';
import { Actions } from '../audit/auditService.js';

// How many example rows of each bucket travel to the browser. The counts are
// exact; the lists are a sample and the screen says so.
const SAMPLE = 100;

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
export async function buildPlan(tenantId, { filter = null } = {}) {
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

  const existing = await clientStore.listForImport(tenantId);
  const plan = planImport(fetched.clients, existing, settings.filter, { customerTypes, relationships });

  return { plan, settings, fetched, pages, lookups: { customerTypes, relationships } };
}

export function presentPlan({ plan, settings, fetched, lookups }) {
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
export async function apply(req, tenantId, { filter = null } = {}) {
  const built = await buildPlan(tenantId, { filter });
  const { plan } = built;

  const applied = await clientStore.applyImportPlan(tenantId, plan);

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
      topLevelIds: plan.filter.topLevelIds,
    },
  });

  return {
    ...presentPlan(built),
    applied: {
      created: applied.created,
      updated: applied.updated,
      syncedAt: applied.syncedAt,
      // Said plainly, because a run that reports only creates and updates
      // reads as though these were handled.
      notTouched: {
        missing: plan.counts.missing,
        blocked: plan.counts.blocked,
      },
    },
  };
}

export async function listFilterOptions(tenantId) {
  const connector = await getHaloConnector(tenantId);
  return connector.listFilterOptions();
}

export async function testConnection(req, tenantId) {
  let result;
  try {
    const connector = await getHaloConnector(tenantId);
    result = await connector.testConnection();
  } catch (err) {
    result = { ok: false, error: err.message, detail: err.detail ?? null };
  }
  await connectorStore.recordTest(tenantId, 'psa', 'halo', {
    ok: result.ok,
    detail: result.ok ? result.detail : result.error,
  }).catch(() => {});
  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_TESTED,
    outcome: result.ok ? 'ok' : 'error',
    objectType: 'connector',
    objectId: 'halo',
    detail: { ok: result.ok, detail: result.detail ?? result.error ?? null },
  });
  return result;
}
