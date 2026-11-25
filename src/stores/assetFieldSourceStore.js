// source_type_fields and asset_field_sources: the vendor's catalogue of
// fields, and which of ours each one fills. The only place with SQL for
// either.

import { query, tx, camelKeys, NotFoundError } from '../db.js';

const CATALOGUE_COLUMNS = `
  id, tenant_id, source, source_type_id, source_field_id, label, type_code,
  sequence, key_field_slot, first_seen_at, last_seen_at
`;

const SOURCE_COLUMNS = `
  id, tenant_id, asset_type_field_id, source, source_field_id, source_label,
  created_by, version, created_at, updated_at
`;

// --- the vendor's catalogue --------------------------------------------------

export async function listCatalogue(tenantId, { source = 'halo', sourceTypeIds = null } = {}) {
  const { rows } = await query(
    `SELECT ${CATALOGUE_COLUMNS} FROM source_type_fields
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
        AND ($3::text[] IS NULL OR source_type_id = ANY($3))
      ORDER BY source_type_id, sequence, lower(label)`,
    [tenantId, source, sourceTypeIds],
  );
  return rows.map(camelKeys);
}

// Recording what the vendor has. Never a decision: seeing a field is not
// deciding what it means here, the same way seeing a type is not.
//
// A field that has gone from the vendor is soft deleted rather than left
// looking current, but only within the types that were actually read, so
// a partial read cannot wipe the catalogue for a type it never asked
// about.
export async function recordCatalogue(tenantId, source, rows, { sourceTypeIds = [] } = {}) {
  return tx(async (client) => {
    for (const row of rows) {
      await client.query(
        `INSERT INTO source_type_fields
           (tenant_id, source, source_type_id, source_field_id, label,
            type_code, sequence, key_field_slot, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (tenant_id, source, source_type_id, source_field_id)
           WHERE deleted_at IS NULL
         DO UPDATE SET
           label = EXCLUDED.label,
           type_code = EXCLUDED.type_code,
           sequence = EXCLUDED.sequence,
           key_field_slot = EXCLUDED.key_field_slot,
           last_seen_at = now(),
           updated_at = now()`,
        [
          tenantId, source, String(row.sourceTypeId), String(row.sourceFieldId),
          row.label, row.typeCode, row.sequence ?? 0, row.keyFieldSlot ?? null,
        ],
      );
    }

    let gone = 0;
    if (sourceTypeIds.length > 0) {
      const { rowCount } = await client.query(
        `UPDATE source_type_fields
            SET deleted_at = now(), updated_at = now()
          WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
            AND source_type_id = ANY($3) AND last_seen_at < now() - interval '1 second'`,
        [tenantId, source, sourceTypeIds.map(String)],
      );
      gone = rowCount;
    }
    return { recorded: rows.length, gone };
  });
}

// slot -> source_field_id, per vendor type. This is what turns key_field2
// on the cheap list call into the id of a field somebody has mapped.
export async function keyFieldSlots(tenantId, { source = 'halo' } = {}) {
  const { rows } = await query(
    `SELECT source_type_id, source_field_id, key_field_slot
       FROM source_type_fields
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
        AND key_field_slot IS NOT NULL`,
    [tenantId, source],
  );
  const byType = new Map();
  for (const row of rows) {
    const slots = byType.get(row.source_type_id) ?? new Map();
    slots.set(row.key_field_slot, row.source_field_id);
    byType.set(row.source_type_id, slots);
  }
  return byType;
}

// --- the mappings ------------------------------------------------------------

export async function listSources(tenantId, { source = 'halo', assetTypeId = null } = {}) {
  const { rows } = await query(
    `SELECT s.${SOURCE_COLUMNS.trim().split(/\s*,\s*/).join(', s.')},
            f.key AS field_key, f.label AS field_label, f.field_type,
            f.options, f.asset_type_id
       FROM asset_field_sources s
       JOIN asset_type_fields f ON f.id = s.asset_type_field_id AND f.deleted_at IS NULL
      WHERE s.tenant_id = $1 AND s.source = $2 AND s.deleted_at IS NULL
        AND ($3::uuid IS NULL OR f.asset_type_id = $3)
      ORDER BY f.position, lower(f.label)`,
    [tenantId, source, assetTypeId],
  );
  return rows.map(camelKeys);
}

export async function setSource(tenantId, {
  assetTypeFieldId, source = 'halo', sourceFieldId, sourceLabel, userId = null,
}) {
  const { rows } = await query(
    `INSERT INTO asset_field_sources
       (tenant_id, asset_type_field_id, source, source_field_id, source_label, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (asset_type_field_id, source) WHERE deleted_at IS NULL
     DO UPDATE SET
       source_field_id = EXCLUDED.source_field_id,
       source_label = EXCLUDED.source_label,
       version = asset_field_sources.version + 1,
       updated_at = now()
     RETURNING ${SOURCE_COLUMNS}`,
    [tenantId, assetTypeFieldId, source, String(sourceFieldId), sourceLabel, userId],
  );
  return camelKeys(rows[0]);
}

// Unmapping leaves every value already imported where it is. They stay
// labelled with where they came from, and the next import simply stops
// refreshing them: removing a mapping is a decision about the future, not
// a decision to destroy the past.
export async function clearSource(tenantId, { assetTypeFieldId, source = 'halo' }) {
  const { rows } = await query(
    `UPDATE asset_field_sources
        SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND asset_type_field_id = $2 AND source = $3
        AND deleted_at IS NULL
      RETURNING ${SOURCE_COLUMNS}`,
    [tenantId, assetTypeFieldId, source],
  );
  if (rows.length === 0) throw new NotFoundError('That field is not mapped');
  return camelKeys(rows[0]);
}

// How many assets carry an imported value for this field, so unmapping can
// say what it is about to stop refreshing.
export async function importedCount(tenantId, assetTypeId, key) {
  const { rows } = await query(
    `SELECT count(*)::integer AS n FROM assets
      WHERE tenant_id = $1 AND asset_type_id = $2 AND deleted_at IS NULL
        AND imported_fields ? $3`,
    [tenantId, assetTypeId, key],
  );
  return rows[0]?.n ?? 0;
}
