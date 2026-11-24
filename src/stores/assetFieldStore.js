// asset_type_fields: which fields a type has. The only place with SQL for
// them.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';

const COLUMNS = `
  id, tenant_id, asset_type_id, key, label, field_type, options,
  section, help, required, position,
  version, created_at, updated_at, deleted_at
`;

export async function listForType(tenantId, assetTypeId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM asset_type_fields
      WHERE tenant_id = $1 AND asset_type_id = $2 AND deleted_at IS NULL
      ORDER BY position, lower(label)`,
    [tenantId, assetTypeId],
  );
  return rows.map(camelKeys);
}

// Every field for every type, so a screen drawing many assets does not
// make one call per type.
export async function listAll(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM asset_type_fields
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY asset_type_id, position, lower(label)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function create(tenantId, assetTypeId, field) {
  const { rows } = await query(
    `INSERT INTO asset_type_fields
       (tenant_id, asset_type_id, key, label, field_type, options,
        section, help, required, position)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
     RETURNING ${COLUMNS}`,
    [
      tenantId, assetTypeId, field.key, field.label, field.fieldType,
      JSON.stringify(field.options ?? []),
      field.section, field.help, field.required, field.position,
    ],
  );
  return camelKeys(rows[0]);
}

// The key is deliberately not updatable. It is what every value already
// typed is stored under, and renaming a label must not orphan them.
export async function update(tenantId, id, field, { version = null } = {}) {
  const { rows } = await query(
    `UPDATE asset_type_fields
        SET label = $3, field_type = $4, options = $5::jsonb,
            section = $6, help = $7, required = $8, position = $9,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        AND ($10::integer IS NULL OR version = $10)
      RETURNING ${COLUMNS}`,
    [
      tenantId, id, field.label, field.fieldType,
      JSON.stringify(field.options ?? []),
      field.section, field.help, field.required, field.position, version,
    ],
  );
  if (rows.length > 0) return camelKeys(rows[0]);

  const { rows: exists } = await query(
    'SELECT 1 FROM asset_type_fields WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL',
    [tenantId, id],
  );
  if (exists.length === 0) throw new NotFoundError('That field does not exist');
  throw new ConflictError('This field was changed by somebody else. Reload and try again.');
}

// Nothing is hard deleted. The values already typed against this key stay
// in assets.fields, untouched: removing a field from a form is not a
// decision to destroy what people wrote in it, and putting the field back
// brings them all into view again.
export async function remove(tenantId, id) {
  const { rows } = await query(
    `UPDATE asset_type_fields
        SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id],
  );
  if (rows.length === 0) throw new NotFoundError('That field does not exist');
  return camelKeys(rows[0]);
}

// How many assets have an answer for this field, so removing one can say
// what it is about to hide.
export async function usage(tenantId, assetTypeId, key) {
  const { rows } = await query(
    `SELECT count(*)::integer AS n FROM assets
      WHERE tenant_id = $1 AND asset_type_id = $2 AND deleted_at IS NULL
        AND fields ? $3`,
    [tenantId, assetTypeId, key],
  );
  return rows[0]?.n ?? 0;
}

export async function reorder(tenantId, assetTypeId, idsInOrder) {
  return tx(async (client) => {
    let n = 0;
    for (const [index, id] of idsInOrder.entries()) {
      const { rowCount } = await client.query(
        `UPDATE asset_type_fields
            SET position = $4, version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND asset_type_id = $2 AND id = $3
            AND deleted_at IS NULL`,
        [tenantId, assetTypeId, id, index],
      );
      n += rowCount;
    }
    return n;
  });
}
