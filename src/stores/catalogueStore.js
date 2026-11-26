// catalogue_applied: what the catalogue has given a tenant, and at
// what version. The only place with SQL for that table.
//
// The catalogue itself is files in the repository. This is the
// ledger, so provisioning can run again without giving a tenant the
// same thing twice.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, kind, catalogue_key, version, subject_id,
  diverged_at, applied_at, created_at, updated_at
`;

export async function listApplied(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM catalogue_applied
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY kind, catalogue_key`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// One row per item per tenant. ON CONFLICT DO NOTHING rather than an
// update, because applying an item twice should be a quiet no, not a
// second copy or a bumped version nobody asked for.
export async function recordApplied(tenantId, { kind, catalogueKey, version, subjectId = null }) {
  const { rows } = await query(
    `INSERT INTO catalogue_applied (tenant_id, kind, catalogue_key, version, subject_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, kind, catalogue_key) WHERE deleted_at IS NULL
     DO NOTHING
     RETURNING ${COLUMNS}`,
    [tenantId, kind, catalogueKey, version ?? 1, subjectId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// Which rows in this tenant came from the catalogue. What a screen
// asks when it wants to say "this standard is Lindentech's, and you
// have not changed it".
export async function subjectsFor(tenantId, kind) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM catalogue_applied
      WHERE tenant_id = $1 AND kind = $2 AND deleted_at IS NULL AND subject_id IS NOT NULL`,
    [tenantId, kind],
  );
  return new Map(rows.map((row) => [String(row.subject_id), camelKeys(row)]));
}

// Noted rather than resolved. A tenant who has edited their copy of a
// catalogue item is why an update is an offer and not an overwrite.
export async function markDiverged(tenantId, kind, catalogueKey) {
  const { rowCount } = await query(
    `UPDATE catalogue_applied SET diverged_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND kind = $2 AND catalogue_key = $3
        AND diverged_at IS NULL AND deleted_at IS NULL`,
    [tenantId, kind, catalogueKey],
  );
  return rowCount;
}
