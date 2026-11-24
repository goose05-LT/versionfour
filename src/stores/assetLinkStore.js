// asset_relationships. One row per fact, read from both ends.

import { query, camelKeys, NotFoundError } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, from_asset_id, to_asset_id, relation, note,
  source, version, created_at, created_by, updated_at, deleted_at
`;

// Every relationship touching this asset, from either end, with the far
// asset's name joined on so the screen never has to go and fetch it.
export async function listForAsset(tenantId, assetId) {
  const { rows } = await query(
    `SELECT r.${COLUMNS.trim().split(/\s*,\s*/).join(', r.')},
            fa.name AS from_asset_name, ft.name AS from_type_name,
            ta.name AS to_asset_name,   tt.name AS to_type_name
       FROM asset_relationships r
       JOIN assets fa ON fa.id = r.from_asset_id AND fa.deleted_at IS NULL
       JOIN assets ta ON ta.id = r.to_asset_id   AND ta.deleted_at IS NULL
       LEFT JOIN asset_types ft ON ft.id = fa.asset_type_id AND ft.deleted_at IS NULL
       LEFT JOIN asset_types tt ON tt.id = ta.asset_type_id AND tt.deleted_at IS NULL
      WHERE r.tenant_id = $1 AND r.deleted_at IS NULL
        AND (r.from_asset_id = $2 OR r.to_asset_id = $2)`,
    [tenantId, assetId],
  );
  return rows.map(camelKeys);
}

// How many relationships each asset of a client has, for the list view.
export async function countsForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT asset_id, count(*)::integer AS n FROM (
        SELECT from_asset_id AS asset_id FROM asset_relationships
         WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL
        UNION ALL
        SELECT to_asset_id FROM asset_relationships
         WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL
     ) both GROUP BY asset_id`,
    [tenantId, clientId],
  );
  return new Map(rows.map((r) => [r.asset_id, r.n]));
}

export async function create(tenantId, { clientId, fromAssetId, toAssetId, relation, note, userId }) {
  const { rows } = await query(
    `INSERT INTO asset_relationships
       (tenant_id, client_id, from_asset_id, to_asset_id, relation, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (from_asset_id, to_asset_id, relation) WHERE deleted_at IS NULL
     DO UPDATE SET note = EXCLUDED.note,
                   version = asset_relationships.version + 1,
                   updated_at = now()
     RETURNING ${COLUMNS}`,
    [tenantId, clientId, fromAssetId, toAssetId, relation, note, userId ?? null],
  );
  return camelKeys(rows[0]);
}

// Nothing is hard deleted, here as everywhere. Somebody unpicking a
// wrong link should leave a trace that it was once believed.
export async function remove(tenantId, id) {
  const { rows } = await query(
    `UPDATE asset_relationships
        SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id],
  );
  if (rows.length === 0) throw new NotFoundError('That link does not exist');
  return camelKeys(rows[0]);
}
