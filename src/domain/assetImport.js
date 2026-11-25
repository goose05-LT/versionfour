// Assets, planned the same way clients and sites are, with the same rules
// about what a sync may not do. Pure: no database, no network.
//
// There is no separate asset filter. An asset is imported when its client
// is, for the same reason sites are: one filter, one place to change it.

import { importedFieldChanges } from './assetFieldSources.js';

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function textOrNull(value) {
  // Halo writes 0 into integer id fields that mean "not set", and an empty
  // string into text ones. Both are absent, and absent is not empty.
  if (typeof value === 'number') return value === 0 ? null : String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed === '0' ? null : trimmed;
}

function intOrNull(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

// An asset's name. Halo has no "name" on an asset: the thing a person reads
// is the inventory number, and some assets have neither.
export function assetName(raw) {
  const inventory = cleanName(raw?.inventory_number);
  if (inventory !== '') return inventory;
  const key = cleanName(raw?.key_field);
  if (key !== '') return key;
  // Never invented. An asset with no name says so rather than being given
  // one that looks real.
  return `Unnamed asset ${intOrNull(raw?.id) ?? ''}`.trim();
}

export function normaliseHaloAsset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const haloId = intOrNull(raw.id);
  if (haloId === null) return null;

  return {
    haloId,
    haloClientId: intOrNull(raw.client_id),
    haloSiteId: intOrNull(raw.site_id),
    name: assetName(raw),
    inventoryNumber: textOrNull(raw.inventory_number),

    sourceTypeId: raw.assettype_id === undefined || raw.assettype_id === null
      ? null
      : String(raw.assettype_id),
    sourceTypeName: cleanName(raw.assettype_name) || null,

    // The three custom field values that arrive free on the list call.
    // Which field each slot holds is per Halo type and is read from the
    // asset type, not guessed here: on WINDOWS_SERVER they are Model, OS
    // Version and Purchase Cost. GET /Asset returns no other field value
    // at all, which is why these three are worth singling out.
    keyFields: {
      1: textOrNull(raw.key_field),
      2: textOrNull(raw.key_field2),
      3: textOrNull(raw.key_field3),
    },

    haloInactive: raw.inactive === true,
    criticality: intOrNull(raw.criticality),

    businessOwner: cleanName(raw.business_owner_name) || null,
    technicalOwner: cleanName(raw.technical_owner_name) || null,
    username: cleanName(raw.username) || null,

    // The join keys. Carried even though nothing reads them yet, the same
    // way itglue_id was on clients, because phase 4 is built on them.
    ninjaId: textOrNull(raw.ninjarmm_id),
    automateId: textOrNull(raw.automate_id),
    auvikId: textOrNull(raw.auvik_device_id),
    dattoId: textOrNull(raw.datto_id),
    itglueUrl: textOrNull(raw.itglue_url),

    body: {
      clientName: cleanName(raw.client_name),
      siteName: cleanName(raw.site_name),
      keyField: cleanName(raw.key_field) || null,
      keyField2: cleanName(raw.key_field2) || null,
      contractRef: cleanName(raw.contract_ref) || null,
      colour: textOrNull(raw.colour),
      externalIds: {
        syncro: textOrNull(raw.syncroid),
        device42: textOrNull(raw.device42_id),
        passportal: textOrNull(raw.passportal_id),
        addigy: textOrNull(raw.addigy_id),
      },
    },
  };
}

export function statusFor(asset) {
  return asset.haloInactive ? 'inactive' : 'active';
}

const COMPARED = [
  'name', 'inventoryNumber', 'haloClientId', 'haloSiteId',
  'sourceTypeId', 'sourceTypeName', 'haloInactive', 'criticality',
  'businessOwner', 'technicalOwner', 'username',
  'ninjaId', 'automateId', 'auvikId', 'dattoId', 'itglueUrl',
];

export function changesBetween(existing, incoming) {
  const changes = [];
  for (const field of COMPARED) {
    const before = existing?.[field] ?? null;
    const after = incoming?.[field] ?? null;
    if (before !== after) changes.push({ field, before, after });
  }
  const nextStatus = statusFor(incoming);
  if (existing && existing.status !== 'archived' && existing.status !== nextStatus) {
    changes.push({ field: 'status', before: existing.status, after: nextStatus });
  }
  // A mapped field whose value moved is a change. Without this an asset
  // whose own columns are identical lands in unchanged, and the first run
  // after somebody maps a field would quietly write nothing.
  changes.push(...importedFieldChanges(existing?.importedFields, incoming?.importedFields));
  return changes;
}

// clientsByHaloId: the clients being kept, after the client filter.
// sitesByHaloId:   the sites already imported, so an asset can be placed.
// typeBySourceId:  the confirmed mappings. An asset whose type is unmapped
//                  still imports, with no VersionFour type.
// What comes in, decided before anything is written. Halo holds 7,939
// assets against managed clients and 2,996 of them are decommissioned, so
// the switches are the difference between an asset list and an archive.
export const DEFAULT_ASSET_FILTER = Object.freeze({
  // 38% of what Halo returns. A decommissioned laptop is history rather
  // than infrastructure, and the honest default for a documentation
  // platform is the list somebody would act on.
  includeInactive: false,
  // A type somebody has deliberately excluded. They still come in by
  // default, flagged, because migration 008 decided that: deleting
  // documentation on the strength of a filing decision is how a
  // documentation platform loses things. This makes that a choice.
  includeExcludedTypes: true,
});

export function normaliseAssetFilter(filter) {
  const source = filter ?? {};
  const bool = (key) => (
    typeof source[key] === 'boolean' ? source[key] : DEFAULT_ASSET_FILTER[key]
  );
  return {
    includeInactive: bool('includeInactive'),
    includeExcludedTypes: bool('includeExcludedTypes'),
  };
}

export function planAssetImport(
  haloAssets,
  existingAssets = [],
  clientsByHaloId = new Map(),
  sitesByHaloId = new Map(),
  typeBySourceId = new Map(),
  filter = DEFAULT_ASSET_FILTER,
  excludedTypeIds = new Set(),
  // Fills in the values of mapped fields, once the asset has a client, a
  // site and a VersionFour type, because the mappings hang off that type.
  // A function rather than more tables passed in: this file stays about
  // what comes in and what changed, not about field mapping.
  decorate = (asset) => asset,
) {
  const rules = normaliseAssetFilter(filter);
  const byHaloId = new Map(
    existingAssets.filter((a) => a.haloId !== null && a.haloId !== undefined)
      .map((a) => [a.haloId, a]),
  );

  const create = [];
  const update = [];
  const unchanged = [];
  const excluded = [];
  const blocked = [];
  const seen = new Set();
  // Counted per vendor type, which is what sorts the mapping worklist.
  const typeCounts = new Map();
  const unmappedTypes = new Map();

  for (const raw of haloAssets ?? []) {
    const asset = normaliseHaloAsset(raw);
    if (!asset) {
      excluded.push({ asset: null, reason: 'record has no usable id' });
      continue;
    }

    const client = clientsByHaloId.get(asset.haloClientId);
    if (!client) {
      excluded.push({ asset, reason: 'its client is not imported' });
      continue;
    }

    // Decommissioned in Halo. Counted before the type is looked at, so an
    // asset nobody is bringing in does not also swell the mapping
    // worklist with a type nobody needs to decide.
    if (asset.haloInactive && !rules.includeInactive) {
      excluded.push({ asset, reason: 'inactive in Halo' });
      continue;
    }

    // A vendor type somebody deliberately excluded on the type map. By
    // default they still come in, flagged, because a filing decision
    // should not delete documentation. This makes leaving them out a
    // choice somebody takes knowingly.
    if (
      !rules.includeExcludedTypes
      && asset.sourceTypeId !== null
      && excludedTypeIds.has(asset.sourceTypeId)
    ) {
      excluded.push({ asset, reason: `its type is excluded: ${asset.sourceTypeName ?? asset.sourceTypeId}` });
      continue;
    }

    if (asset.sourceTypeId !== null) {
      typeCounts.set(asset.sourceTypeId, (typeCounts.get(asset.sourceTypeId) ?? 0) + 1);
    }

    const mappedType = asset.sourceTypeId === null
      ? null
      : typeBySourceId.get(asset.sourceTypeId) ?? null;

    // An unmapped type is a worklist row, not a reason to drop the asset.
    if (!mappedType && asset.sourceTypeName) {
      const row = unmappedTypes.get(asset.sourceTypeId) ?? {
        sourceId: asset.sourceTypeId,
        sourceName: asset.sourceTypeName,
        count: 0,
      };
      row.count += 1;
      unmappedTypes.set(asset.sourceTypeId, row);
    }

    seen.add(asset.haloId);
    const site = asset.haloSiteId === null ? null : sitesByHaloId.get(asset.haloSiteId) ?? null;
    const placed = decorate({
      ...asset,
      clientId: client.id,
      clientName: client.name,
      siteId: site?.id ?? null,
      siteName: site?.name ?? null,
      assetTypeId: mappedType?.id ?? null,
      assetTypeName: mappedType?.name ?? null,
    });

    const current = byHaloId.get(asset.haloId);
    if (!current) {
      create.push({ asset: placed, status: statusFor(asset) });
      continue;
    }
    if (current.status === 'archived') {
      blocked.push({ asset: placed, current, reason: 'archived here, still in Halo' });
      continue;
    }
    const changes = changesBetween(current, placed);
    if (changes.length === 0) {
      unchanged.push({ asset: placed, current });
      continue;
    }
    update.push({ asset: placed, current, changes, status: statusFor(asset) });
  }

  const missing = existingAssets
    .filter((a) => a.haloId !== null && a.haloId !== undefined && !seen.has(a.haloId))
    .filter((a) => a.status !== 'archived')
    .map((current) => ({ current, reason: 'in VersionFour but not in the filtered Halo set' }));

  const unmapped = [...unmappedTypes.values()].sort((a, b) => b.count - a.count);

  return {
    create,
    update,
    unchanged,
    excluded,
    blocked,
    missing,
    typeCounts,
    unmappedTypes: unmapped,
    counts: {
      fetched: (haloAssets ?? []).length,
      create: create.length,
      update: update.length,
      unchanged: unchanged.length,
      excluded: excluded.length,
      blocked: blocked.length,
      missing: missing.length,
      unmappedTypes: unmapped.length,
      // The honest headline: how many assets have no VersionFour type.
      assetsWithoutType: unmapped.reduce((sum, row) => sum + row.count, 0),
    },
  };
}
