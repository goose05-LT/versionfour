// Assets: the import, and the type map behind it.
//
// Assets follow clients, like sites do. There is no separate asset filter.

import { getHaloConnector } from '../connectors/index.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import * as assetFieldSourceStore from '../stores/assetFieldSourceStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import { planAssetImport, normaliseAssetFilter, DEFAULT_ASSET_FILTER } from '../domain/assetImport.js';
import { buildMappingView, mappingSummary, suggestFor } from '../domain/assetTypes.js';
import {
  describeSourceField, fieldFromSource, importedFieldsFor, refusalFor,
} from '../domain/assetFieldSources.js';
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
      excludedAt: m.excludedAt,
      excludedReason: m.excludedReason,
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

// Excluding a vendor type: a decision that it does not belong here, which
// is different from not having decided. The assets are marked rather than
// deleted, because deleting documentation on the strength of a filing
// decision is how a documentation platform loses things.
export async function excludeType(req, tenantId, { sourceId, reason = null, undo = false }) {
  const mapping = undo
    ? await assetTypeStore.unexcludeMapping(tenantId, { source: SOURCE, sourceId })
    : await assetTypeStore.excludeMapping(tenantId, {
      source: SOURCE, sourceId, userId: req.user?.id ?? null, reason,
    });

  const marked = await assetStore.markTypeExcluded(tenantId, {
    source: SOURCE,
    sourceTypeId: sourceId,
    excluded: !undo,
  });

  await req.audit({
    tenantId,
    action: Actions.ASSET_TYPE_EXCLUDED,
    outcome: 'ok',
    objectType: 'asset_type_mapping',
    objectId: String(sourceId),
    detail: {
      sourceName: mapping.sourceName,
      excluded: !undo,
      reason,
      assetsMarked: marked,
    },
  });

  return { mapping, assetsMarked: marked };
}

// Confirms every suggestion that nobody has decided on yet.
//
// This is still a person confirming: they are looking at the list, with
// every suggestion and its reasoning on screen, and acting on all of it at
// once. What the rule forbids is a mapping applied without anybody seeing
// it, not a decision made about more than one row.
//
// Only rows with a suggestion are touched. A type deliberately left
// unsuggested, like MAC, stays unmapped, which is the point of marking it
// deliberate in the first place.
export async function acceptSuggestions(req, tenantId, { only = null } = {}) {
  const view = await mappingView(tenantId);
  const byKey = new Map(view.types.map((t) => [t.key, t]));

  const candidates = view.mappings.filter((row) => (
    !row.mappedTypeKey
    && row.suggestedTypeKey
    && (only === null || only.includes(row.sourceId))
  ));

  const accepted = [];
  for (const row of candidates) {
    const type = byKey.get(row.suggestedTypeKey);
    if (!type) continue;
    const retyped = await assetStore.applyTypeToExisting(tenantId, {
      source: SOURCE,
      sourceTypeId: row.sourceId,
      assetTypeId: type.id,
    });
    await assetTypeStore.confirmMapping(tenantId, {
      source: SOURCE,
      sourceId: row.sourceId,
      assetTypeId: type.id,
      userId: req.user?.id ?? null,
    });
    accepted.push({
      sourceName: row.sourceName,
      typeName: type.name,
      assetsRetyped: retyped,
    });
  }

  await req.audit({
    tenantId,
    action: Actions.ASSET_TYPE_MAPPED,
    outcome: 'ok',
    objectType: 'asset_type_mapping',
    detail: {
      bulk: true,
      confirmed: accepted.length,
      assetsRetyped: accepted.reduce((sum, row) => sum + row.assetsRetyped, 0),
      // Which ones, not just how many. A trail that says "49" cannot answer
      // why a particular asset ended up where it did.
      mapped: accepted.map((row) => `${row.sourceName} to ${row.typeName}`),
    },
  });

  return {
    accepted,
    confirmed: accepted.length,
    assetsRetyped: accepted.reduce((sum, row) => sum + row.assetsRetyped, 0),
    // Said plainly: these were left alone and why.
    leftAlone: view.mappings.filter((row) => !row.mappedTypeKey && !row.suggestedTypeKey).length,
  };
}

// Fetches assets for the imported clients and works out what would change.
// Writes nothing.
export async function buildPlan(tenantId, { onProgress = null } = {}) {
  const connector = await getHaloConnector(tenantId);

  // listForPull, not listForImport: our own company is linked to a Halo
  // client on purpose, and our own laptops and firewalls are assets.
  const clients = await clientStore.listForPull(tenantId);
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
  const excludedTypeIds = await assetTypeStore.excludedSourceIds(tenantId, { source: SOURCE });
  const existing = await assetStore.listForImport(tenantId);
  const { filter } = await getFilter(tenantId);
  const decorate = await fieldDecorator(tenantId);
  const plan = planAssetImport(
    assets, existing, clientsByHaloId, sitesByHaloId, typeMap, filter, excludedTypeIds,
    decorate,
  );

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

export const FILTER_KEY = 'asset_import_filter';

export async function getFilter(tenantId) {
  const row = await settingsStore.get(tenantId, FILTER_KEY);
  return {
    filter: normaliseAssetFilter(row?.value ?? DEFAULT_ASSET_FILTER),
    version: row?.version ?? null,
    // Absent is not empty: never saved and saved-as-the-default are
    // different facts, and the first run is gated on it being saved.
    isDefault: !row,
  };
}

export async function saveFilter(tenantId, filter, { version = null } = {}) {
  const cleaned = normaliseAssetFilter(filter);
  const row = await settingsStore.put(tenantId, FILTER_KEY, cleaned, { version });
  return { filter: cleaned, version: row.version, isDefault: false };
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

// --- vendor field mapping ---------------------------------------------------
//
// Reading the vendor's catalogue is cheap: one small call per asset type,
// and no assets touched. Reading a VALUE is not: GET /Asset returns none of
// them, so every field but the three key fields is a request per asset.
// Step one maps the free three. See docs/ASSETS.md.

// Which vendor fields can fill fields on one of our types.
//
// Our type may be fed by several Halo types, so the catalogue is the union
// of their fields. A field id means the same field across every Halo type,
// which is what makes the union safe.
export async function fieldSourceView(tenantId, assetTypeId) {
  const [fields, mappings, mapRows] = await Promise.all([
    assetFieldStore.listForType(tenantId, assetTypeId),
    assetFieldSourceStore.listSources(tenantId, { source: SOURCE, assetTypeId }),
    assetTypeStore.listMappings(tenantId, { source: SOURCE }),
  ]);

  const feeding = mapRows.filter((row) => row.assetTypeId === assetTypeId);
  const sourceTypeIds = feeding.map((row) => row.sourceId);

  const catalogue = sourceTypeIds.length === 0
    ? []
    : await assetFieldSourceStore.listCatalogue(tenantId, { source: SOURCE, sourceTypeIds });

  const mappedBySourceId = new Map(mappings.map((m) => [m.sourceFieldId, m.fieldKey]));

  // One row per field id across every Halo type feeding this one. The
  // lowest sequence wins, so the order reads like the Halo form.
  const byFieldId = new Map();
  for (const row of catalogue) {
    const seen = byFieldId.get(row.sourceFieldId);
    if (seen) {
      seen.onTypes.add(row.sourceTypeId);
      seen.keyFieldSlot = seen.keyFieldSlot ?? row.keyFieldSlot;
      if (row.sequence < seen.sequence) seen.sequence = row.sequence;
      continue;
    }
    byFieldId.set(row.sourceFieldId, { ...row, onTypes: new Set([row.sourceTypeId]) });
  }

  const available = [...byFieldId.values()]
    .sort((a, b) => a.sequence - b.sequence)
    .map((row) => ({
      ...describeSourceField(row, {
        mappedToFieldKey: mappedBySourceId.get(row.sourceFieldId) ?? null,
      }),
      onTypeCount: row.onTypes.size,
    }));

  const mappedByFieldId = new Map(mappings.map((m) => [m.assetTypeFieldId, m]));

  return {
    // Never read means nobody has pressed the button. Nothing read means
    // Halo has no fields on these types. Opposite facts.
    neverRead: catalogue.length === 0,
    sourceTypes: feeding.map((row) => ({ sourceId: row.sourceId, sourceName: row.sourceName })),
    available,
    refused: available.filter((row) => !row.mappable).length,
    free: available.filter((row) => row.free).length,
    fields: fields.map((field) => {
      const mapped = mappedByFieldId.get(field.id) ?? null;
      return {
        id: field.id,
        key: field.key,
        label: field.label,
        fieldType: field.fieldType,
        source: mapped
          ? { sourceFieldId: mapped.sourceFieldId, sourceLabel: mapped.sourceLabel }
          : null,
      };
    }),
  };
}

// Reads the vendor's field catalogue for every Halo type that is mapped
// onto one of ours. Mapped only: there is no point asking Halo about the
// fields of a type nobody has decided to bring in.
export async function readFieldCatalogue(req, tenantId) {
  const connector = await getHaloConnector(tenantId);
  const mapRows = await assetTypeStore.listMappings(tenantId, { source: SOURCE });
  const sourceTypeIds = [...new Set(
    mapRows.filter((row) => row.assetTypeId !== null).map((row) => row.sourceId),
  )];

  if (sourceTypeIds.length === 0) {
    return { types: 0, fields: 0, failed: [], recorded: 0, gone: 0 };
  }

  const { fields, failed } = await connector.readFieldCatalogue(sourceTypeIds);
  const result = await assetFieldSourceStore.recordCatalogue(
    tenantId, SOURCE, fields, { sourceTypeIds },
  );

  await req.audit({
    tenantId,
    action: Actions.ASSET_FIELD_CATALOGUE_READ,
    outcome: failed.length > 0 ? 'partial' : 'ok',
    objectType: 'asset_field_catalogue',
    // Counts, never the catalogue itself.
    detail: { types: sourceTypeIds.length, fields: fields.length, failed: failed.length },
  });

  return { types: sourceTypeIds.length, fields: fields.length, failed, ...result };
}

async function catalogueRow(tenantId, sourceFieldId) {
  const rows = await assetFieldSourceStore.listCatalogue(tenantId, { source: SOURCE });
  return rows.find((row) => row.sourceFieldId === String(sourceFieldId)) ?? null;
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// Mapping one of our fields onto a vendor field.
export async function mapField(req, tenantId, { assetTypeFieldId, sourceFieldId }) {
  const row = await catalogueRow(tenantId, sourceFieldId);
  if (!row) throw badRequest('That is not a field Halo has told us about');

  // Refused on the server. A password field rejected by a dropdown that
  // does not list it is not refused, it is hidden.
  const refused = refusalFor(row.typeCode);
  if (refused) throw badRequest(refused);

  const saved = await assetFieldSourceStore.setSource(tenantId, {
    assetTypeFieldId,
    source: SOURCE,
    sourceFieldId: row.sourceFieldId,
    sourceLabel: row.label,
    userId: req.user?.id ?? null,
  });

  await req.audit({
    tenantId,
    action: Actions.ASSET_FIELD_MAPPED,
    outcome: 'ok',
    objectType: 'asset_type_field',
    objectId: assetTypeFieldId,
    detail: {
      sourceFieldId: row.sourceFieldId,
      sourceLabel: row.label,
      free: row.keyFieldSlot !== null,
    },
  });
  return saved;
}

export async function unmapField(req, tenantId, assetTypeFieldId) {
  const cleared = await assetFieldSourceStore.clearSource(tenantId, {
    assetTypeFieldId, source: SOURCE,
  });
  await req.audit({
    tenantId,
    action: Actions.ASSET_FIELD_UNMAPPED,
    outcome: 'ok',
    objectType: 'asset_type_field',
    objectId: assetTypeFieldId,
    detail: { sourceFieldId: cleared.sourceFieldId, sourceLabel: cleared.sourceLabel },
  });
  return cleared;
}

// Adding a field and its mapping in one step, because nobody wants to type
// "Serial Number" twice to say the same thing.
export async function addFieldFromSource(req, tenantId, assetTypeId, sourceFieldId) {
  const row = await catalogueRow(tenantId, sourceFieldId);
  if (!row) throw badRequest('That is not a field Halo has told us about');

  const existing = await assetFieldStore.listForType(tenantId, assetTypeId);
  const made = fieldFromSource(row, { taken: existing.map((f) => f.key) });
  if (!made.ok) throw badRequest(made.error);

  const field = await assetFieldStore.create(tenantId, assetTypeId, {
    ...made.field,
    section: null,
    help: null,
    required: false,
    position: existing.length,
  });
  await mapField(req, tenantId, { assetTypeFieldId: field.id, sourceFieldId: row.sourceFieldId });
  return field;
}

// The function the import uses to fill mapped fields. Built once per run
// rather than once per asset: 7,939 assets is not the place to be asking
// the database what a mapping is.
export async function fieldDecorator(tenantId) {
  const [sources, slotsByType] = await Promise.all([
    assetFieldSourceStore.listSources(tenantId, { source: SOURCE }),
    assetFieldSourceStore.keyFieldSlots(tenantId, { source: SOURCE }),
  ]);
  if (sources.length === 0) return (asset) => asset;

  const byAssetType = new Map();
  for (const row of sources) {
    const list = byAssetType.get(row.assetTypeId) ?? [];
    list.push({
      source: row.source,
      sourceFieldId: row.sourceFieldId,
      sourceLabel: row.sourceLabel,
      field: {
        key: row.fieldKey,
        label: row.fieldLabel,
        fieldType: row.fieldType,
        options: row.options ?? [],
      },
    });
    byAssetType.set(row.assetTypeId, list);
  }

  return (asset) => {
    const forType = byAssetType.get(asset.assetTypeId);
    // An asset whose type nobody has mapped has no fields to fill. Not an
    // error, and the commonest case on the first run.
    if (!forType) return { ...asset, importedFields: {} };
    return {
      ...asset,
      importedFields: importedFieldsFor(asset, { slotsByType, sources: forType }),
    };
  };
}
