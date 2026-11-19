// clients. The spine: every other table added from here carries a client_id,
// and entitlement is checked against this table on every read.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';

const COLUMNS = `
  id, tenant_id, halo_id, name, top_level_id, top_level_name,
  status, archived_at, archived_by, halo_inactive, stopped, is_vip, is_account,
  itglue_id, xero_id, xero_tenant_id, accounts_id,
  customer_type, customer_type_name,
  body, source, last_synced_at,
  version, created_at, updated_at, deleted_at
`;

// The shape planImport compares against. Kept narrow on purpose: the plan
// only needs what the import can change.
const IMPORT_COLUMNS = `
  id, halo_id, name, top_level_id, top_level_name, status,
  halo_inactive, stopped, is_vip, is_account,
  itglue_id, xero_id, xero_tenant_id, accounts_id,
  customer_type, customer_type_name, version
`;

export async function listForImport(tenantId) {
  const { rows } = await query(
    `SELECT ${IMPORT_COLUMNS} FROM clients WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function list(tenantId, filters = {}) {
  const {
    status = null,
    topLevelId = null,
    search = null,
    includeArchived = false,
    limit = 500,
    offset = 0,
  } = filters;

  const where = ['tenant_id = $1', 'deleted_at IS NULL'];
  const params = [tenantId];
  // replaceAll, not replace: a clause that uses the same parameter twice,
  // such as the search below, would otherwise leave a literal $N behind.
  const add = (clause, value) => {
    params.push(value);
    where.push(clause.replaceAll('$N', '$' + params.length));
  };

  if (status) add('status = $N', status);
  else if (!includeArchived) where.push(`status <> 'archived'`);

  if (topLevelId !== null) add('top_level_id = $N', topLevelId);
  if (search) add(`(name ILIKE '%' || $N || '%' OR accounts_id ILIKE '%' || $N || '%')`, search);

  params.push(Math.min(Math.max(Number(limit) || 500, 1), 2000));
  params.push(Math.max(Number(offset) || 0, 0));

  const { rows } = await query(
    `SELECT ${COLUMNS} FROM clients
      WHERE ${where.join(' AND ')}
      ORDER BY status, lower(name)
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows.map(camelKeys);
}

export async function counts(tenantId) {
  const { rows } = await query(
    `SELECT status, count(*)::integer AS n
       FROM clients WHERE tenant_id = $1 AND deleted_at IS NULL
      GROUP BY status`,
    [tenantId],
  );
  const out = { active: 0, inactive: 0, archived: 0, total: 0 };
  for (const row of rows) {
    out[row.status] = row.n;
    out.total += row.n;
  }
  return out;
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM clients WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function topLevelsInUse(tenantId) {
  const { rows } = await query(
    `SELECT top_level_id, top_level_name, count(*)::integer AS n
       FROM clients
      WHERE tenant_id = $1 AND deleted_at IS NULL AND top_level_id IS NOT NULL
      GROUP BY top_level_id, top_level_name
      ORDER BY top_level_name`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

const WRITE_FIELDS = [
  'name', 'topLevelId', 'topLevelName', 'haloInactive', 'stopped',
  'isVip', 'isAccount', 'itglueId', 'xeroId', 'xeroTenantId', 'accountsId',
  'customerType', 'customerTypeName',
];

function valuesFor(client) {
  return [
    client.name,
    client.topLevelId,
    client.topLevelName,
    client.haloInactive,
    client.stopped,
    client.isVip,
    client.isAccount,
    client.itglueId,
    client.xeroId,
    client.xeroTenantId,
    client.accountsId,
    client.customerType,
    client.customerTypeName,
    JSON.stringify(client.body ?? {}),
  ];
}

// Applies a plan from domain/clientImport in one transaction, so a half
// applied import is not a state anybody can be looking at.
//
// It does exactly what the plan says and nothing more. No deletes, no
// archiving: those are human decisions and a sync must never make them.
export async function applyImportPlan(tenantId, plan) {
  return tx(async (client) => {
    const applied = { created: 0, updated: 0 };
    const syncedAt = new Date();

    for (const row of plan.create) {
      await client.query(
        `INSERT INTO clients
           (tenant_id, halo_id, name, top_level_id, top_level_name, halo_inactive,
            stopped, is_vip, is_account, itglue_id, xero_id, xero_tenant_id,
            accounts_id, customer_type, customer_type_name, body, status, source, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'halo', $18)
         ON CONFLICT DO NOTHING`,
        [tenantId, row.client.haloId, ...valuesFor(row.client), row.status, syncedAt],
      );
      applied.created += 1;
    }

    for (const row of plan.update) {
      await client.query(
        `UPDATE clients
            SET name = $3, top_level_id = $4, top_level_name = $5, halo_inactive = $6,
                stopped = $7, is_vip = $8, is_account = $9, itglue_id = $10,
                xero_id = $11, xero_tenant_id = $12, accounts_id = $13,
                customer_type = $14, customer_type_name = $15, body = $16,
                status = $17, last_synced_at = $18,
                version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND halo_id = $2 AND deleted_at IS NULL
            AND status <> 'archived'`,
        [tenantId, row.client.haloId, ...valuesFor(row.client), row.status, syncedAt],
      );
      applied.updated += 1;
    }

    // Touched so the screen can say when a client was last confirmed against
    // Halo, even on a run where nothing about it changed.
    if (plan.unchanged.length > 0) {
      await client.query(
        `UPDATE clients SET last_synced_at = $2
          WHERE tenant_id = $1 AND halo_id = ANY($3::integer[]) AND deleted_at IS NULL`,
        [tenantId, syncedAt, plan.unchanged.map((r) => r.client.haloId)],
      );
    }

    return { ...applied, syncedAt };
  });
}

// A person's decision, never a sync's.
export async function archive(tenantId, id, version, userId) {
  const { rows } = await query(
    `UPDATE clients
        SET status = 'archived', archived_at = now(), archived_by = $4,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, version, userId],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

export async function unarchive(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE clients
        SET status = CASE WHEN halo_inactive THEN 'inactive' ELSE 'active' END,
            archived_at = NULL, archived_by = NULL,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        AND status = 'archived'
      RETURNING ${COLUMNS}`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

// Separate, later, explicitly confirmed, and still not a hard delete.
// Documentation that can vanish without trace is not documentation.
export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE clients SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id, name`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

async function explainWriteFailure(tenantId, id) {
  const current = await findById(tenantId, id);
  if (!current) throw new NotFoundError('Client not found');
  throw new ConflictError('This client was changed by somebody else. Reload and try again.');
}

export { WRITE_FIELDS };
