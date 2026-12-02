// Network information. The only place with SQL for it.
//
// Scoped by tenant and by client. Nothing is hard deleted. There is no
// column here for a wifi key, and that is deliberate: see migration 022.

import { query, camelKeys, noRowError } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, site_id, name, kind, vlan_id, cidr, gateway,
  dhcp_range, dns, ssid, security, notes, source, source_system_id,
  external_ref, last_fetched_at, created_by, updated_by,
  version, created_at, updated_at, deleted_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

export async function listForClient(tenantId, clientId, filters = {}) {
  const where = ['n.tenant_id = $1', 'n.client_id = $2', 'n.deleted_at IS NULL'];
  const params = [tenantId, clientId];

  if (filters.siteId) {
    params.push(filters.siteId);
    where.push(`n.site_id = $${params.length}`);
  }
  if (filters.kind) {
    params.push(filters.kind);
    where.push(`n.kind = $${params.length}`);
  }

  const { rows } = await query(
    `SELECT ${prefixed(COLUMNS, 'n')}, s.name AS site_name, sys.name AS system_name
       FROM networks n
       LEFT JOIN sites s ON s.id = n.site_id AND s.deleted_at IS NULL
       LEFT JOIN systems sys ON sys.id = n.source_system_id AND sys.deleted_at IS NULL
      WHERE ${where.join(' AND ')}
      ORDER BY lower(s.name) NULLS FIRST, n.vlan_id NULLS LAST, lower(n.name)`,
    params,
  );
  return rows.map(camelKeys);
}

export async function countsByClient(tenantId) {
  const { rows } = await query(
    `SELECT client_id, count(*)::integer AS n
       FROM networks
      WHERE tenant_id = $1 AND deleted_at IS NULL
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(COLUMNS, 'n')}, s.name AS site_name, sys.name AS system_name
       FROM networks n
       LEFT JOIN sites s ON s.id = n.site_id AND s.deleted_at IS NULL
       LEFT JOIN systems sys ON sys.id = n.source_system_id AND sys.deleted_at IS NULL
      WHERE n.tenant_id = $1 AND n.id = $2 AND n.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function create(tenantId, data, userId) {
  const { rows } = await query(
    `INSERT INTO networks
       (tenant_id, client_id, site_id, name, kind, vlan_id, cidr, gateway,
        dhcp_range, dns, ssid, security, notes, source, source_system_id,
        external_ref, last_fetched_at, created_by, updated_by)
     VALUES ($1, $2, $3, $4, COALESCE($5, 'vlan'), $6, $7, $8, $9, $10, $11,
             $12, $13, COALESCE($14, 'hand'), $15, $16, $17, $18, $18)
     RETURNING ${COLUMNS}`,
    [
      tenantId, data.clientId, data.siteId ?? null, data.name, data.kind ?? null,
      data.vlanId ?? null, data.cidr ?? null, data.gateway ?? null,
      data.dhcpRange ?? null, data.dns ?? null, data.ssid ?? null,
      data.security ?? null, data.notes ?? null, data.source ?? null,
      data.sourceSystemId ?? null, data.externalRef ?? null,
      data.lastFetchedAt ?? null, userId ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function update(tenantId, id, data, version, userId) {
  const { rows } = await query(
    `UPDATE networks
        SET site_id = CASE WHEN $4::boolean THEN $5 ELSE site_id END,
            name = COALESCE($6, name),
            kind = COALESCE($7, kind),
            vlan_id = CASE WHEN $8::boolean THEN $9 ELSE vlan_id END,
            cidr = CASE WHEN $10::boolean THEN $11 ELSE cidr END,
            gateway = CASE WHEN $12::boolean THEN $13 ELSE gateway END,
            dhcp_range = CASE WHEN $14::boolean THEN $15 ELSE dhcp_range END,
            dns = CASE WHEN $16::boolean THEN $17 ELSE dns END,
            ssid = CASE WHEN $18::boolean THEN $19 ELSE ssid END,
            security = CASE WHEN $20::boolean THEN $21 ELSE security END,
            notes = CASE WHEN $22::boolean THEN $23 ELSE notes END,
            updated_by = $24,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [
      tenantId, id, version,
      data.siteId !== undefined, data.siteId ?? null,
      data.name ?? null, data.kind ?? null,
      data.vlanId !== undefined, data.vlanId ?? null,
      data.cidr !== undefined, data.cidr ?? null,
      data.gateway !== undefined, data.gateway ?? null,
      data.dhcpRange !== undefined, data.dhcpRange ?? null,
      data.dns !== undefined, data.dns ?? null,
      data.ssid !== undefined, data.ssid ?? null,
      data.security !== undefined, data.security ?? null,
      data.notes !== undefined, data.notes ?? null,
      userId ?? null,
    ],
  );
  if (!rows[0]) {
    throw await noRowError('networks', tenantId, id, {
      thing: 'network', conflict: 'that network changed since you opened it',
    });
  }
  return camelKeys(rows[0]);
}

export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE networks SET deleted_at = now(), version = version + 1
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (!rows[0]) {
    throw await noRowError('networks', tenantId, id, {
      thing: 'network', conflict: 'that network changed since you opened it',
    });
  }
  return true;
}
