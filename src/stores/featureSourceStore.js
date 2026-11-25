// feature_sources: which vendor signal answers a plan feature. The only
// place with SQL for that table.
//
// Same shape as asset_field_sources, and for the same reason: what a
// vendor calls a thing and what Lindentech calls it are two different
// names for one fact, and the join between them is a stored decision
// rather than a rule in the code.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, feature_id, source, source_key, created_by,
  version, created_at, updated_at
`;

export async function listForSource(tenantId, source) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM feature_sources
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL`,
    [tenantId, source],
  );
  return rows.map(camelKeys);
}

// A Map from feature id to the vendor key that answers it. What the
// client Security section asks for.
export async function keyByFeature(tenantId, source) {
  const rows = await listForSource(tenantId, source);
  return new Map(rows.map((row) => [String(row.featureId), row.sourceKey]));
}

// Map one feature onto one vendor key.
//
// The two unique indexes mean a key can only answer one feature and a
// feature can only have one key per source. Moving a key from one
// feature to another therefore has to clear it off the old one first,
// and that is done here rather than left to the caller, because a
// half applied move leaves the screen showing one product twice.
export async function setSource(tenantId, { featureId, source, sourceKey, createdBy = null }) {
  await query(
    `UPDATE feature_sources SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_key = $3
        AND feature_id <> $4 AND deleted_at IS NULL`,
    [tenantId, source, sourceKey, featureId],
  );

  const { rows } = await query(
    `INSERT INTO feature_sources (tenant_id, feature_id, source, source_key, created_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, feature_id, source) WHERE deleted_at IS NULL
     DO UPDATE SET
       source_key = EXCLUDED.source_key,
       created_by = EXCLUDED.created_by,
       version = feature_sources.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [tenantId, featureId, source, sourceKey, createdBy],
  );
  return camelKeys(rows[0]);
}

export async function clearSource(tenantId, featureId, source) {
  const { rowCount } = await query(
    `UPDATE feature_sources SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND feature_id = $2 AND source = $3 AND deleted_at IS NULL`,
    [tenantId, featureId, source],
  );
  return rowCount;
}
