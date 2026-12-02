// settings. Small keyed JSON per tenant, so a filter can grow a field
// without a migration.

import { query, camelKeys, ConflictError } from '../db.js';

const COLUMNS = 'id, tenant_id, key, value, version, created_at, updated_at';

export async function get(tenantId, key) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM settings WHERE tenant_id = $1 AND key = $2`,
    [tenantId, key],
  );
  return camelKeys(rows[0]) ?? null;
}

// Returns the stored value, or the fallback when nothing has been saved.
// Absent is not empty: the caller can tell the two apart by calling get().
export async function value(tenantId, key, fallback = null) {
  const row = await get(tenantId, key);
  return row ? row.value : fallback;
}

export async function put(tenantId, key, newValue, { version = null } = {}) {
  const existing = await get(tenantId, key);

  if (!existing) {
    const { rows } = await query(
      `INSERT INTO settings (tenant_id, key, value) VALUES ($1, $2, $3)
       RETURNING ${COLUMNS}`,
      [tenantId, key, JSON.stringify(newValue)],
    );
    return camelKeys(rows[0]);
  }

  if (version !== null && Number(version) !== existing.version) {
    throw new ConflictError('This setting was changed by somebody else. Reload and try again.');
  }

  const { rows } = await query(
    `UPDATE settings SET value = $3, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND key = $2
      RETURNING ${COLUMNS}`,
    [tenantId, key, JSON.stringify(newValue)],
  );
  return camelKeys(rows[0]);
}

export const Keys = {
  CLIENT_IMPORT: 'client_import',
  // How often documentation is read again, tenant wide. One small
  // number, which is exactly what this table is for.
  DOCUMENT_REVIEW: 'document_review',
};
