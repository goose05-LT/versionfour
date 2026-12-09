// sites. Every row carries a client_id as well as a tenant_id, and that is
// what entitlement is checked against.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';
import { visibilityClause } from './visibility.js';

const COLUMNS = `
  id, tenant_id, client_id, halo_id, halo_client_id, name,
  status, archived_at, archived_by, halo_inactive, stopped,
  phone, timezone, itglue_id, ninja_id, azure_tenant_id,
  address, body, source, last_synced_at, detail_fetched_at,
  version, created_at, updated_at, deleted_at
`;

const IMPORT_COLUMNS = `
  id, client_id, halo_id, halo_client_id, name, status,
  halo_inactive, stopped, phone, timezone,
  itglue_id, ninja_id, azure_tenant_id, address, version
`;

export async function listForImport(tenantId) {
  const { rows } = await query(
    `SELECT ${IMPORT_COLUMNS} FROM sites WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function listForClient(tenantId, clientId, { includeArchived = false } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM sites
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL
        AND ($3::boolean OR status <> 'archived')
      ORDER BY status, lower(name)`,
    [tenantId, clientId, includeArchived],
  );
  return rows.map(camelKeys);
}

export async function countsByClient(tenantId) {
  const { rows } = await query(
    `SELECT client_id, count(*)::integer AS n
       FROM sites
      WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'archived'
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

// The "N sites" chip on the client list. `access` narrows it to the
// clients the person asking may see, because a count is an answer too:
// three clients on screen and nine hundred sites in the chip says how
// big Lindentech is to somebody who was shown three clients.
export async function counts(tenantId, access = null) {
  const params = [tenantId];
  const where = ['tenant_id = $1', 'deleted_at IS NULL'];
  const visible = visibilityClause(access, 'client_id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  const { rows } = await query(
    `SELECT status, count(*)::integer AS n FROM sites
      WHERE ${where.join(' AND ')} GROUP BY status`,
    params,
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
    `SELECT ${COLUMNS} FROM sites WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

// The detail-only columns are written through a flag rather than
// unconditionally. On a run that did not fetch GET /Site/{id} the import
// does not know these values, and not knowing is not the same as Halo not
// having them. Writing them anyway would wipe the Ninja and ITGlue links.
export async function applyImportPlan(tenantId, plan) {
  return tx(async (client) => {
    const applied = { created: 0, updated: 0 };
    const syncedAt = new Date();

    for (const row of plan.create) {
      const s = row.site;
      await client.query(
        `INSERT INTO sites
           (tenant_id, client_id, halo_id, halo_client_id, name, status,
            halo_inactive, stopped, phone, timezone,
            itglue_id, ninja_id, azure_tenant_id, address, body,
            source, last_synced_at, detail_fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 'halo', $16, $17)
         ON CONFLICT DO NOTHING`,
        [
          tenantId, s.clientId, s.haloId, s.haloClientId, s.name, row.status,
          s.haloInactive, s.stopped, s.phone, s.timezone,
          s.itglueId, s.ninjaId, s.azureTenantId,
          JSON.stringify(s.address ?? {}), JSON.stringify(s.body ?? {}),
          syncedAt, s.hasDetail ? syncedAt : null,
        ],
      );
      applied.created += 1;
    }

    for (const row of plan.update) {
      const s = row.site;
      await client.query(
        `UPDATE sites
            SET client_id = $3, halo_client_id = $4, name = $5, status = $6,
                halo_inactive = $7, stopped = $8, phone = $9, timezone = $10,
                itglue_id       = CASE WHEN $15 THEN $11 ELSE itglue_id END,
                ninja_id        = CASE WHEN $15 THEN $12 ELSE ninja_id END,
                azure_tenant_id = CASE WHEN $15 THEN $13 ELSE azure_tenant_id END,
                address         = CASE WHEN $15 THEN $14::jsonb ELSE address END,
                detail_fetched_at = CASE WHEN $15 THEN $16 ELSE detail_fetched_at END,
                last_synced_at = $16,
                version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND halo_id = $2 AND deleted_at IS NULL
            AND status <> 'archived'`,
        [
          tenantId, s.haloId, s.clientId, s.haloClientId, s.name, row.status,
          s.haloInactive, s.stopped, s.phone, s.timezone,
          s.itglueId, s.ninjaId, s.azureTenantId,
          JSON.stringify(s.address ?? {}),
          Boolean(s.hasDetail), syncedAt,
        ],
      );
      applied.updated += 1;
    }

    if (plan.unchanged.length > 0) {
      await client.query(
        `UPDATE sites SET last_synced_at = $2
          WHERE tenant_id = $1 AND halo_id = ANY($3::integer[]) AND deleted_at IS NULL`,
        [tenantId, syncedAt, plan.unchanged.map((r) => r.site.haloId)],
      );
    }

    return { ...applied, syncedAt };
  });
}

// A site nobody imported.
//
// Glyn, 08/12/2026: "assume integrations wont exist for every platform.
// Therefore, everything must have the ability to manually add it."
//
// Until today every row here arrived through applyImportPlan, so a
// client whose PSA does not know about their second office could not
// have that office documented at all. halo_id stays null, which keeps
// it out of every import comparison: the plan matches on halo_id, and
// its `missing` list already skips rows without one, so an import can
// neither overwrite this row nor report it as gone.
export async function createByHand(tenantId, {
  clientId, name, phone = null, address = null,
}) {
  const { rows } = await query(
    `INSERT INTO sites (tenant_id, client_id, name, phone, address, source, status)
     VALUES ($1, $2, $3, $4, $5, 'hand', 'active')
     RETURNING ${COLUMNS}`,
    [tenantId, clientId, String(name).trim(), phone, JSON.stringify(address ?? {})],
  );
  return camelKeys(rows[0]);
}

// The hand-written half of a site: what somebody here typed about
// getting in, who to ring, where the comms cupboard is.
//
// Only `body`. The name, the address and the phone come from Halo and
// are its to change, so this cannot touch them: an import that found a
// field edited here would have to raise a conflict, and the honest way
// to avoid that is to not offer the edit.
export async function updateBody(tenantId, id, body, version) {
  const { rows } = await query(
    `UPDATE sites SET body = $4, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, version, JSON.stringify(body ?? {})],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

// The name, phone and address, but only on a site nobody imported.
//
// `source = 'hand'` is in the WHERE clause rather than checked in the
// route, so the rule holds wherever this is called from. On a Halo site
// those three fields are Halo's and the next import would simply write
// over the edit, which is a worse answer than not offering it. On a site
// somebody typed there is nothing to conflict with: they own all of it.
export async function updateHandDetails(tenantId, id, { name, phone, address }, version) {
  const { rows } = await query(
    `UPDATE sites
        SET name = $4, phone = $5, address = $6,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3
        AND source = 'hand' AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, version, String(name).trim(), phone, JSON.stringify(address ?? {})],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

export async function archive(tenantId, id, version, userId) {
  const { rows } = await query(
    `UPDATE sites SET status = 'archived', archived_at = now(), archived_by = $4,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, version, userId],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

export async function unarchive(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE sites
        SET status = CASE WHEN halo_inactive THEN 'inactive' ELSE 'active' END,
            archived_at = NULL, archived_by = NULL,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        AND status = 'archived'
      RETURNING ${COLUMNS}`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE sites SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id, name`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

async function explain(tenantId, id) {
  const current = await findById(tenantId, id);
  if (!current) throw new NotFoundError('Site not found');
  throw new ConflictError('This site was changed by somebody else. Reload and try again.');
}
