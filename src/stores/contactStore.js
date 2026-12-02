// client_contacts: a client's own people. The only place with SQL for it.
//
// Not `users`. Nothing in here can sign in.

import {
  query, tx, camelKeys, noRowError, NotFoundError, ConflictError,
} from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, site_id, halo_id, name, first_name, last_name,
  job_title, email, phone, mobile, is_key_contact, is_service_account,
  halo_inactive, entra_oid, source, last_fetched_at, notes, body,
  version, created_at, updated_at, deleted_at
`;

const WITH_SITE = `
  ${COLUMNS.trim().split(/\s*,\s*/).map((c) => `c.${c}`).join(', ')},
  s.name AS site_name
`;

export async function listForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${WITH_SITE}
       FROM client_contacts c
       LEFT JOIN sites s ON s.id = c.site_id AND s.deleted_at IS NULL
      WHERE c.tenant_id = $1 AND c.client_id = $2 AND c.deleted_at IS NULL
      ORDER BY c.is_key_contact DESC, lower(c.name)`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function countsByClient(tenantId) {
  const { rows } = await query(
    `SELECT client_id, count(*)::integer AS n
       FROM client_contacts
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND (halo_inactive IS NOT TRUE)
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${WITH_SITE}
       FROM client_contacts c
       LEFT JOIN sites s ON s.id = c.site_id AND s.deleted_at IS NULL
      WHERE c.tenant_id = $1 AND c.id = $2 AND c.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function create(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO client_contacts
       (tenant_id, client_id, site_id, halo_id, name, first_name, last_name,
        job_title, email, phone, mobile, is_key_contact, is_service_account,
        halo_inactive, entra_oid, source, last_fetched_at, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
             COALESCE($12, false), COALESCE($13, false), $14, $15,
             COALESCE($16, 'hand'), $17, $18)
     RETURNING ${COLUMNS}`,
    [
      tenantId, data.clientId, data.siteId ?? null, data.haloId ?? null,
      data.name, data.firstName ?? null, data.lastName ?? null,
      data.jobTitle ?? null, data.email ?? null, data.phone ?? null,
      data.mobile ?? null, data.isKeyContact ?? null, data.isServiceAccount ?? null,
      data.haloInactive ?? null, data.entraOid ?? null, data.source ?? null,
      data.lastFetchedAt ?? null, data.notes ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// What a person edits. Optimistic concurrency, because two technicians
// editing the same contact is ordinary.
//
// Each nullable field takes a boolean flag beside it, so clearing a field
// and leaving it alone are different instructions. COALESCE cannot say
// "make this null".
export async function update(tenantId, id, version, data) {
  const has = (key) => Object.prototype.hasOwnProperty.call(data, key);
  const { rows } = await query(
    `UPDATE client_contacts
        SET name = COALESCE($4, name),
            job_title = CASE WHEN $5::boolean THEN $6 ELSE job_title END,
            email = CASE WHEN $7::boolean THEN $8 ELSE email END,
            phone = CASE WHEN $9::boolean THEN $10 ELSE phone END,
            mobile = CASE WHEN $11::boolean THEN $12 ELSE mobile END,
            notes = CASE WHEN $13::boolean THEN $14 ELSE notes END,
            site_id = CASE WHEN $15::boolean THEN $16 ELSE site_id END,
            is_key_contact = COALESCE($17, is_key_contact),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null,
      has('jobTitle'), data.jobTitle ?? null,
      has('email'), data.email ?? null,
      has('phone'), data.phone ?? null,
      has('mobile'), data.mobile ?? null,
      has('notes'), data.notes ?? null,
      has('siteId'), data.siteId ?? null,
      typeof data.isKeyContact === 'boolean' ? data.isKeyContact : null,
    ],
  );
  if (!rows[0]) {
    const current = await findById(tenantId, id);
    if (!current) throw new NotFoundError('contact not found');
    throw new ConflictError('This contact was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

// Nothing is hard deleted.
export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE client_contacts SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (!rows[0]) {
    throw await noRowError('client_contacts', tenantId, id, {
      thing: 'contact', conflict: 'Contact was changed or is already deleted',
    });
  }
  return { ok: true };
}

// --- what the import writes ---------------------------------------------------

export async function listImported(tenantId) {
  const { rows } = await query(
    `SELECT id, client_id, halo_id, name, first_name, last_name, job_title,
            email, phone, mobile, is_key_contact, is_service_account,
            halo_inactive, entra_oid, source
       FROM client_contacts
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// One transaction for the whole plan, because a half applied import is the
// worst of both: nobody can tell what ran.
//
// A contact typed by hand has no halo id and is not in the plan at all, so
// this cannot touch one.
export async function applyImportPlan(tenantId, plan, { siteByHaloId = new Map(), clientByHaloId = new Map() } = {}) {
  return tx(async (client) => {
    let created = 0;
    let updated = 0;

    for (const row of plan.create) {
      const clientId = clientByHaloId.get(Number(row.haloClientId));
      if (!clientId) continue;
      await client.query(
        `INSERT INTO client_contacts
           (tenant_id, client_id, site_id, halo_id, name, first_name, last_name,
            job_title, email, phone, mobile, is_key_contact, is_service_account,
            halo_inactive, entra_oid, source, last_fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'halo', now())
         ON CONFLICT (tenant_id, halo_id) WHERE deleted_at IS NULL AND halo_id IS NOT NULL
         DO NOTHING`,
        [
          tenantId, clientId, siteByHaloId.get(Number(row.haloSiteId)) ?? null,
          row.haloId, row.name, row.firstName, row.lastName, row.jobTitle,
          row.email, row.phone, row.mobile, row.isKeyContact,
          row.isServiceAccount, row.inactive, row.entraOid,
        ],
      );
      created += 1;
    }

    for (const row of plan.update) {
      await client.query(
        `UPDATE client_contacts
            SET name = $3, first_name = $4, last_name = $5, job_title = $6,
                email = $7, phone = $8, mobile = $9, is_key_contact = $10,
                is_service_account = $11, halo_inactive = $12, entra_oid = $13,
                site_id = COALESCE($14, site_id),
                last_fetched_at = now(),
                version = version + 1,
                updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [
          tenantId, row.id, row.name, row.firstName, row.lastName, row.jobTitle,
          row.email, row.phone, row.mobile, row.isKeyContact,
          row.isServiceAccount, row.inactive, row.entraOid,
          siteByHaloId.get(Number(row.haloSiteId)) ?? null,
        ],
      );
      updated += 1;
    }

    // Everything matched this run is stamped, including the unchanged ones.
    // "Last fetched" is a fact about the run, not about whether anything
    // moved, and a page that says a stale time because nothing changed is
    // the lie this product exists to avoid.
    const touched = [...plan.create, ...plan.update].map((r) => r.haloId);
    if (touched.length) {
      await client.query(
        `UPDATE client_contacts SET last_fetched_at = now()
          WHERE tenant_id = $1 AND halo_id = ANY($2::integer[]) AND deleted_at IS NULL`,
        [tenantId, touched],
      );
    }

    return { created, updated, syncedAt: new Date().toISOString() };
  });
}

export async function stampFetched(tenantId, haloIds = []) {
  if (!haloIds.length) return 0;
  const { rowCount } = await query(
    `UPDATE client_contacts SET last_fetched_at = now()
      WHERE tenant_id = $1 AND halo_id = ANY($2::integer[]) AND deleted_at IS NULL`,
    [tenantId, haloIds],
  );
  return rowCount;
}
