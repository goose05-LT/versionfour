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

// Every mapping, whichever vendor it is for. Ordered so that a row
// read twice is read the same way round both times.
export async function listAll(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM feature_sources
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY source, source_key`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// A Map from feature id to what answers it: { source, sourceKey }.
//
// One entry per feature, not one per feature per source. The write
// path keeps a feature to a single source, because two systems
// answering one row needs a rule for disagreement and there is no
// honest one. If two ever existed, the ordering above makes which one
// wins stable rather than whatever the planner returned first.
export async function sourceByFeature(tenantId) {
  const rows = await listAll(tenantId);
  const map = new Map();
  for (const row of rows) {
    const key = String(row.featureId);
    if (map.has(key)) continue;
    map.set(key, { source: row.source, sourceKey: row.sourceKey });
  }
  return map;
}

// Map one feature onto one vendor key.
//
// Three things have to be true afterwards, and the first two are what
// the unique indexes already enforce:
//
//   a key answers at most one feature
//   a feature has at most one key per source
//   a feature is answered by at most one SOURCE
//
// The third is not in the schema, because the index is per source. It
// is enforced here instead: mapping EasyDMARC onto a feature Huntress
// already answers clears the Huntress one. Two systems answering one
// row would need a rule for when they disagree, and "Huntress says
// running, EasyDMARC says partial" has no honest resolution.
//
// Both clears happen before the insert, because a half applied move
// leaves the screen showing one product twice.
export async function setSource(tenantId, { featureId, source, sourceKey, createdBy = null }) {
  // This key is no longer answering any other feature.
  await query(
    `UPDATE feature_sources SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_key = $3
        AND feature_id <> $4 AND deleted_at IS NULL`,
    [tenantId, source, sourceKey, featureId],
  );

  // And no other vendor is answering this feature.
  await query(
    `UPDATE feature_sources SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND feature_id = $2 AND source <> $3 AND deleted_at IS NULL`,
    [tenantId, featureId, source],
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

// Whichever vendor was answering it. The screen offers one control per
// feature, because a feature has one source, so clearing it should not
// need the caller to know which one it was.
export async function clearAllForFeature(tenantId, featureId) {
  const { rowCount } = await query(
    `UPDATE feature_sources SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND feature_id = $2 AND deleted_at IS NULL`,
    [tenantId, featureId],
  );
  return rowCount;
}
