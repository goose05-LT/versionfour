// assets. Every row carries a client_id, which is what entitlement is
// checked against, and may carry a site_id.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';
import { visibilityClause } from './visibility.js';

const COLUMNS = `
  id, tenant_id, client_id, site_id, halo_id, halo_client_id, halo_site_id,
  name, inventory_number, source, source_type_id, source_type_name, asset_type_id,
  status, archived_at, archived_by, halo_inactive, criticality,
  business_owner, technical_owner, username,
  ninja_id, automate_id, auvik_id, datto_id, itglue_url,
  body, fields, imported_fields, last_synced_at, version, created_at, updated_at, deleted_at
`;

const IMPORT_COLUMNS = `
  id, client_id, site_id, halo_id, halo_client_id, halo_site_id,
  name, inventory_number, source_type_id, source_type_name, asset_type_id,
  status, halo_inactive, criticality,
  business_owner, technical_owner, username,
  ninja_id, automate_id, auvik_id, datto_id, itglue_url, imported_fields, version
`;

export async function listForImport(tenantId) {
  const { rows } = await query(
    `SELECT ${IMPORT_COLUMNS} FROM assets WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function listForClient(tenantId, clientId, { includeArchived = false } = {}) {
  const { rows } = await query(
    `SELECT a.${COLUMNS.trim().split(/\s*,\s*/).join(', a.')},
            t.name AS type_name, t.kind AS type_kind, t.key AS type_key,
            s.name AS site_name
       FROM assets a
       LEFT JOIN asset_types t ON t.id = a.asset_type_id AND t.deleted_at IS NULL
       LEFT JOIN sites s ON s.id = a.site_id AND s.deleted_at IS NULL
      WHERE a.tenant_id = $1 AND a.client_id = $2 AND a.deleted_at IS NULL
        AND ($3::boolean OR a.status <> 'archived')
      ORDER BY t.sort NULLS LAST, lower(a.name)`,
    [tenantId, clientId, includeArchived],
  );
  return rows.map(camelKeys);
}

// Every asset of these types across the whole tenant, with the client it
// belongs to named. For joining a vendor that has no idea who its records
// belong to: Synergy Wholesale is one flat reseller account holding every
// domain Lindentech have ever registered for anybody, so the question
// "whose is this" can only be answered from here.
//
// `access` narrows it to the clients the person asking may see, because a
// list of every domain Lindentech manages is itself a client list.
export async function listByTypeKeys(tenantId, typeKeys = [], access = null) {
  const keys = [...new Set(typeKeys.map(String).filter(Boolean))];
  if (keys.length === 0) return [];

  const values = [tenantId, keys];
  const push = (value) => `$${values.push(value)}`;
  const visible = visibilityClause(access, "a.client_id", push);

  const { rows } = await query(
    `SELECT a.id, a.client_id, a.name, a.status, a.source, a.asset_type_id,
            a.archived_at, a.last_synced_at,
            t.key AS type_key, t.name AS type_name,
            c.name AS client_name
       FROM assets a
       JOIN asset_types t ON t.id = a.asset_type_id AND t.deleted_at IS NULL
       JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
      WHERE a.tenant_id = $1 AND a.deleted_at IS NULL
        AND t.key = ANY($2::text[])
        ${visible ? `AND ${visible}` : ""}
      ORDER BY lower(a.name)`,
    values,
  );
  return rows.map(camelKeys);
}

export async function countsByClient(tenantId) {
  const { rows } = await query(
    `SELECT client_id, count(*)::integer AS n FROM assets
      WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'archived'
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

// `access` narrows these to the clients the person asking may see. A
// count is an answer too: how many machines Lindentech looks after is
// not something a technician who was shown three clients was shown.
export async function counts(tenantId, access = null) {
  const params = [tenantId];
  const where = ['tenant_id = $1', 'deleted_at IS NULL'];
  const visible = visibilityClause(access, 'client_id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  const { rows } = await query(
    `SELECT status, count(*)::integer AS n FROM assets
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

// Assets that imported with no VersionFour type. Not an error state: a
// worklist, and the screen that shows it is the point of the mapping table.
export async function countsByType(tenantId, access = null) {
  const params = [tenantId];
  const where = ['a.tenant_id = $1', 'a.deleted_at IS NULL', "a.status <> 'archived'"];
  const visible = visibilityClause(access, 'a.client_id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  const { rows } = await query(
    `SELECT t.id AS type_id, t.name AS type_name, t.kind, count(*)::integer AS n
       FROM assets a
       LEFT JOIN asset_types t ON t.id = a.asset_type_id AND t.deleted_at IS NULL
      WHERE ${where.join(' AND ')}
      GROUP BY t.id, t.name, t.kind, t.sort
      ORDER BY t.sort NULLS LAST`,
    params,
  );
  return rows.map(camelKeys);
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM assets WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

// The detail page. Everything a person reads about one asset in a single
// call, including the names behind the ids, because a page that fires
// four requests to draw one record is four chances to be half drawn.
export async function findForDetail(tenantId, id) {
  const { rows } = await query(
    `SELECT a.${COLUMNS.trim().split(/\s*,\s*/).join(', a.')},
            t.name AS type_name, t.kind AS type_kind, t.key AS type_key,
            s.name AS site_name,
            c.name AS client_name
       FROM assets a
       LEFT JOIN asset_types t ON t.id = a.asset_type_id AND t.deleted_at IS NULL
       LEFT JOIN sites s ON s.id = a.site_id AND s.deleted_at IS NULL
       JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
      WHERE a.tenant_id = $1 AND a.id = $2 AND a.deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

// The hand typed values. Deliberately the only thing this writes: the
// import never names this column, which is what makes "hand written
// beats imported" structural rather than a convention.
export async function saveFields(tenantId, id, values, { version = null } = {}) {
  const { rows } = await query(
    `UPDATE assets
        SET fields = $3::jsonb, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        AND ($4::integer IS NULL OR version = $4)
      RETURNING ${COLUMNS}`,
    [tenantId, id, JSON.stringify(values ?? {}), version],
  );
  if (rows.length > 0) return camelKeys(rows[0]);

  const { rows: exists } = await query(
    'SELECT 1 FROM assets WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL',
    [tenantId, id],
  );
  if (exists.length === 0) throw new NotFoundError('That asset does not exist');
  throw new ConflictError('This asset was changed by somebody else. Reload and try again.');
}

// One vendor's imported fields, written without disturbing another's.
//
// A domain asset can carry facts from Halo and facts from the registrar
// at the same time, under different keys, and a registrar read that
// replaced the whole column would silently drop Halo's. So the entries
// this source owns are removed and the new ones put back, and every
// other entry is left exactly as it was.
//
// assets.fields is not named here and never will be: that column is
// what somebody typed, and hand written beats imported.
export async function replaceImportedFieldsFromSource(tenantId, id, source, fields = {}) {
  const { rows } = await query(
    `UPDATE assets
        SET imported_fields = (
              SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
                FROM jsonb_each(COALESCE(imported_fields, '{}'::jsonb))
               WHERE value->>'source' IS DISTINCT FROM $3
            ) || $4::jsonb,
            -- Not synced is not up to date. The screen reads this to say
            -- when, and a write that did not set it would make a record
            -- fetched in October look like one fetched this morning.
            last_synced_at = now(),
            -- Bumped, as the Halo import bumps it. Somebody with the
            -- field form open is editing a record the registrar has
            -- since changed, and being told to reload is the honest
            -- outcome rather than a save over the top of it.
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, source, JSON.stringify(fields ?? {})],
  );
  if (rows.length === 0) throw new NotFoundError('That asset does not exist');
  return camelKeys(rows[0]);
}

function valuesFor(a) {
  return [
    a.clientId, a.siteId, a.haloClientId, a.haloSiteId,
    a.name, a.inventoryNumber, a.sourceTypeId, a.sourceTypeName, a.assetTypeId,
    a.haloInactive, a.criticality,
    a.businessOwner, a.technicalOwner, a.username,
    a.ninjaId, a.automateId, a.auvikId, a.dattoId, a.itglueUrl,
    JSON.stringify(a.body ?? {}),
    // Written by the import and only by the import. assets.fields is the
    // other way round, and no statement in this file names both.
    JSON.stringify(a.importedFields ?? {}),
  ];
}

export async function applyImportPlan(tenantId, plan) {
  return tx(async (client) => {
    const applied = { created: 0, updated: 0 };
    const syncedAt = new Date();

    for (const row of plan.create) {
      await client.query(
        `INSERT INTO assets
           (tenant_id, halo_id, client_id, site_id, halo_client_id, halo_site_id,
            name, inventory_number, source_type_id, source_type_name, asset_type_id,
            halo_inactive, criticality, business_owner, technical_owner, username,
            ninja_id, automate_id, auvik_id, datto_id, itglue_url, body, imported_fields,
            status, source, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 $16, $17, $18, $19, $20, $21, $22, $23, $24, 'halo', $25)
         ON CONFLICT DO NOTHING`,
        [tenantId, row.asset.haloId, ...valuesFor(row.asset), row.status, syncedAt],
      );
      applied.created += 1;
    }

    for (const row of plan.update) {
      await client.query(
        `UPDATE assets
            SET client_id = $3, site_id = $4, halo_client_id = $5, halo_site_id = $6,
                name = $7, inventory_number = $8,
                source_type_id = $9, source_type_name = $10, asset_type_id = $11,
                halo_inactive = $12, criticality = $13,
                business_owner = $14, technical_owner = $15, username = $16,
                ninja_id = $17, automate_id = $18, auvik_id = $19, datto_id = $20,
                itglue_url = $21, body = $22, imported_fields = $23,
                status = $24, last_synced_at = $25,
                version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND halo_id = $2 AND deleted_at IS NULL
            AND status <> 'archived'`,
        [tenantId, row.asset.haloId, ...valuesFor(row.asset), row.status, syncedAt],
      );
      applied.updated += 1;
    }

    if (plan.unchanged.length > 0) {
      await client.query(
        `UPDATE assets SET last_synced_at = $2
          WHERE tenant_id = $1 AND halo_id = ANY($3::integer[]) AND deleted_at IS NULL`,
        [tenantId, syncedAt, plan.unchanged.map((r) => r.asset.haloId)],
      );
    }

    return { ...applied, syncedAt };
  });
}

// Applies a newly confirmed mapping to the assets already imported, so
// confirming a type does not mean waiting for the next sync to see it.
export async function applyTypeToExisting(tenantId, { source = 'halo', sourceTypeId, assetTypeId }) {
  const { rowCount } = await query(
    `UPDATE assets SET asset_type_id = $4, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_type_id = $3
        AND deleted_at IS NULL AND status <> 'archived'`,
    [tenantId, source, String(sourceTypeId), assetTypeId],
  );
  return rowCount;
}

// Marks the assets of an excluded type. They are not deleted: they keep
// their Halo type and stop being something to deal with.
export async function markTypeExcluded(tenantId, { source = 'halo', sourceTypeId, excluded }) {
  const { rowCount } = await query(
    `UPDATE assets SET type_excluded = $4, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_type_id = $3 AND deleted_at IS NULL`,
    [tenantId, source, String(sourceTypeId), excluded],
  );
  return rowCount;
}

export async function archive(tenantId, id, version, userId) {
  const { rows } = await query(
    `UPDATE assets SET status = 'archived', archived_at = now(), archived_by = $4,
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
    `UPDATE assets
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
    `UPDATE assets SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id, name`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explain(tenantId, id);
  return camelKeys(rows[0]);
}

async function explain(tenantId, id) {
  const current = await findById(tenantId, id);
  if (!current) throw new NotFoundError('Asset not found');
  throw new ConflictError('This asset was changed by somebody else. Reload and try again.');
}

// An asset created here rather than imported.
//
// The first write path into `assets` that is not the Halo import, and
// it is deliberately narrow: a name, a client and a type. Everything
// else about the asset is filled in by a person afterwards or by a
// sync that owns that field.
//
// `source` is the system that told us the thing exists, not the system
// that owns it. A domain adopted from EasyDMARC carries source
// 'easydmarc' and no halo_id, so the screen can say where it came from
// and the Halo import will never think it owns it.
//
// 08/12/2026: `hand` joined that list, and it is the one that matters.
// Until then everything in this table arrived from Halo or from an
// adoption, so a thing no integration reports could not be documented at
// all. Glyn: "assume integrations wont exist for every platform.
// Therefore, everything must have the ability to manually add it."
// A hand-written asset is the same row as an imported one, which is what
// makes the overlay work: a sync that later learns about it writes into
// imported_fields, where typed values already beat it and a disagreement
// is raised rather than applied.
export async function createFromSource(tenantId, {
  clientId, name, assetTypeId = null, source, sourceTypeName = null,
  siteId = null,
}) {
  const { rows } = await query(
    `INSERT INTO assets
       (tenant_id, client_id, site_id, name, source, source_type_name, asset_type_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
     RETURNING ${COLUMNS}`,
    [tenantId, clientId, siteId, String(name).trim(), source, sourceTypeName, assetTypeId],
  );
  return camelKeys(rows[0]);
}
