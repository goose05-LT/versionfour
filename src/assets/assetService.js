// Assets: the import, and the type map behind it.
//
// Assets follow clients, like sites do. There is no separate asset filter.

import { getHaloConnector } from '../connectors/index.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import { planAssetImport } from '../domain/assetImport.js';
import { buildMappingView, mappingSummary, suggestFor } from '../domain/assetTypes.js';
import { Actions } from '../audit/auditService.js';

const SAMPLE = 100;
const SOURCE = 'halo';

// Called on boot. Seeding once is safe; a list somebody has since edited is
// left exactly as they left it.
export async function ensureTypes(tenantId) {
  const existing = await assetTypeStore.listTypes(tenantId);
  if (existing.length > 0) return { seeded: 0, total: existing.length };
  const result = await assetTypeStore.seedTypes(tenantId);
  return { seeded: result.inserted, total: result.total };
}

export async function listTypes(tenantId) {
  return assetTypeStore.listTypes(tenantId);
}

// The mapping screen. Every vendor type seen, with its suggestion and the
// number of assets behind it.
export async function mappingView(tenantId) {
  const [types, mappings] = await Promise.all([
    assetTypeStore.listTypes(tenantId),
    assetTypeStore.listMappings(tenantId, { source: SOURCE }),
  ]);

  const sourceTypes = mappings.map((m) => ({
    id: m.sourceId,
    name: m.sourceName,
    assetCount: m.assetCount,
  }));

  const view = buildMappingView(
    sourceTypes,
    mappings.map((m) => ({
      sourceId: m.sourceId,
      assetTypeKey: m.assetTypeKey,
      assetTypeName: m.assetTypeName,
      confirmedAt: m.confirmedAt,
    })),
    types,
  );

  return { types, mappings: view, summary: mappingSummary(view) };
}

export async function confirmMapping(req, tenantId, { sourceId, assetTypeId }) {
  const mapping = await assetTypeStore.confirmMapping(tenantId, {
    source: SOURCE,
    sourceId,
    assetTypeId,
    userId: req.user?.id ?? null,
  });

  // Confirming a type takes effect now, not at the next sync. Waiting a day
  // to see the result of a decision is how somebody stops making them.
  const retyped = await assetStore.applyTypeToExisting(tenantId, {
    source: SOURCE,
    sourceTypeId: sourceId,
    assetTypeId,
  });

  await req.audit({
    tenantId,
    action: Actions.ASSET_TYPE_MAPPED,
    outcome: 'ok',
    objectType: 'asset_type_mapping',
    objectId: String(sourceId),
    detail: {
      sourceName: mapping.sourceName,
      assetTypeId,
      cleared: assetTypeId === null,
      assetsRetyped: retyped,
    },
  });

  return { mapping, assetsRetyped: retyped };
}

// Fetches assets for the imported clients and works out what would change.
// Writes nothing.
export async function buildPlan(tenantId, { onProgress = null } = {}) {
  const connector = await getHaloConnector(tenantId);

  const clients = await clientStore.listForImport(tenantId);
  const live = clients.filter((c) => c.status !== 'archived' && c.haloId !== null);
  const clientsByHaloId = new Map(live.map((c) => [c.haloId, { id: c.id, name: c.name }]));

  // One sweep per client, because GET /Asset caps page_size at 50 and
  // client_id filters server side. 65 small sweeps, not 235 pages.
  const { assets, failed } = await connector.listAssets(
    live.map((c) => c.haloId),
    { onProgress },
  );

  const sitesByHaloId = new Map(
    (await siteStore.listForImport(tenantId))
      .filter((s) => s.haloId !== null && s.haloId !== undefined)
      .map((s) => [s.haloId, { id: s.id, name: s.name }]),
  );

  const typeMap = await assetTypeStore.confirmedMap(tenantId, { source: SOURCE });
  const existing = await assetStore.listForImport(tenantId);
  const plan = planAssetImport(assets, existing, clientsByHaloId, sitesByHaloId, typeMap);

  return { plan, fetched: { assets: assets.length, failed }, clientsSwept: live.length };
}

// Records every vendor type seen, with a suggestion for the ones nobody has
// decided yet. Seeing a type is not deciding what it means.
async function recordTypes(tenantId, plan) {
  const [types, haloTypes] = await Promise.all([
    assetTypeStore.listTypes(tenantId),
    // The full list from Halo, so a type with no assets still appears and
    // can be mapped before anything arrives carrying it.
    getHaloConnector(tenantId).then((c) => c.listAssetTypes()).catch(() => []),
  ]);
  const byKey = new Map(types.map((t) => [t.key, t]));

  const seenIds = new Set([...plan.typeCounts.keys()]);
  const all = new Map();
  for (const t of haloTypes) all.set(String(t.id), { sourceId: String(t.id), sourceName: t.name });
  for (const row of [...plan.create, ...plan.update, ...plan.unchanged]) {
    const id = row.asset.sourceTypeId;
    if (id === null || all.has(id)) continue;
    all.set(id, { sourceId: id, sourceName: row.asset.sourceTypeName ?? `Halo type ${id}` });
  }

  const seen = [...all.values()].map((row) => {
    const suggestion = suggestFor(row.sourceName, types);
    const suggested = suggestion.key ? byKey.get(suggestion.key) ?? null : null;
    return {
      ...row,
      assetCount: plan.typeCounts.get(row.sourceId) ?? 0,
      suggestedTypeId: suggested?.id ?? null,
      suggestionReason: suggestion.reason,
    };
  });

  await assetTypeStore.recordSeenTypes(tenantId, SOURCE, seen);
  return { typesSeen: seen.length, withAssets: seenIds.size };
}

export function presentPlan({ plan, fetched, clientsSwept }) {
  return {
    clientsSwept,
    haloTotal: fetched.assets,
    // Best effort per client, and a client whose assets would not load is
    // named rather than passed over.
    clientsFailed: fetched.failed.length,
    counts: plan.counts,
    sampleSize: SAMPLE,
    truncated: {
      create: plan.create.length > SAMPLE,
      update: plan.update.length > SAMPLE,
    },
    create: plan.create.slice(0, SAMPLE).map((row) => ({
      haloId: row.asset.haloId,
      name: row.asset.name,
      clientName: row.asset.clientName,
      siteName: row.asset.siteName,
      sourceTypeName: row.asset.sourceTypeName,
      // Absent is not empty: no type because nobody mapped it yet.
      assetTypeName: row.asset.assetTypeName,
      status: row.status,
      ninjaId: row.asset.ninjaId,
    })),
    update: plan.update.slice(0, SAMPLE).map((row) => ({
      haloId: row.asset.haloId,
      name: row.asset.name,
      clientName: row.asset.clientName,
      changes: row.changes,
    })),
    unmappedTypes: plan.unmappedTypes.slice(0, 60),
    missing: plan.missing.map((row) => ({
      id: row.current.id, name: row.current.name, reason: row.reason,
    })),
    blocked: plan.blocked.map((row) => ({ name: row.asset.name, reason: row.reason })),
  };
}

export async function preview(req, tenantId) {
  const built = await buildPlan(tenantId);
  const types = await recordTypes(tenantId, built.plan);

  await req.audit({
    tenantId,
    action: Actions.ASSET_IMPORT_PREVIEW,
    outcome: 'ok',
    objectType: 'asset_import',
    detail: { ...built.plan.counts, clientsSwept: built.clientsSwept, ...types },
  });

  return { ...presentPlan(built), types };
}

export async function apply(req, tenantId) {
  const built = await buildPlan(tenantId);
  const types = await recordTypes(tenantId, built.plan);
  const applied = await assetStore.applyImportPlan(tenantId, built.plan);

  await req.audit({
    tenantId,
    action: Actions.ASSET_IMPORT_APPLIED,
    outcome: 'ok',
    objectType: 'asset_import',
    detail: {
      ...built.plan.counts,
      created: applied.created,
      updated: applied.updated,
      clientsSwept: built.clientsSwept,
      clientsFailed: built.fetched.failed.length,
      ...types,
    },
  });

  return {
    ...presentPlan(built),
    types,
    applied: {
      created: applied.created,
      updated: applied.updated,
      syncedAt: applied.syncedAt,
      notTouched: {
        missing: built.plan.counts.missing,
        blocked: built.plan.counts.blocked,
        // Said plainly: these arrived, they just have no type yet.
        withoutType: built.plan.counts.assetsWithoutType,
      },
    },
  };
}
