// Access levels: what an account may do here.
//
// A level is a key, a name and a set of permissions. The key is the join
// to Entra, because an enterprise app role's `value` is matched against
// it, so renaming one is an interface change and not a label change.
//
// Administrator holds everything in code rather than as rows. See the
// reasoning in domain/permissions.js; the short version is that a stored
// set goes quietly out of date the next time an area is added.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';
import * as permissions from '../domain/permissions.js';

const COLUMNS = `
  id, tenant_id, key, name, description, built_in, position,
  version, created_at, updated_at, deleted_at
`;

function _row(row) {
  if (!row) return null;
  const level = camelKeys(row);
  level.permissions = level.key === permissions.ADMIN_KEY
    ? [...permissions.ALL]
    : permissions.clean(row.permissions ?? []);
  // Said out loud rather than left for a screen to work out, because
  // "everything, including whatever is added next" is the whole reason
  // the administrator level has no rows of its own.
  level.holdsEverything = level.key === permissions.ADMIN_KEY;
  return level;
}

const WITH_PERMISSIONS = `
  (SELECT coalesce(array_agg(p.permission ORDER BY p.permission), '{}')
     FROM access_level_permissions p
    WHERE p.level_id = l.id) AS permissions
`;

export async function list(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS.split(',').map((c) => `l.${c.trim()}`).join(', ')}, ${WITH_PERMISSIONS}
       FROM access_levels l
      WHERE l.tenant_id = $1 AND l.deleted_at IS NULL
      ORDER BY l.position, l.name`,
    [tenantId],
  );
  return rows.map(_row);
}

export async function findByKey(tenantId, key) {
  const { rows } = await query(
    `SELECT ${COLUMNS.split(',').map((c) => `l.${c.trim()}`).join(', ')}, ${WITH_PERMISSIONS}
       FROM access_levels l
      WHERE l.tenant_id = $1 AND l.key = $2 AND l.deleted_at IS NULL`,
    [tenantId, key],
  );
  return _row(rows[0]);
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${COLUMNS.split(',').map((c) => `l.${c.trim()}`).join(', ')}, ${WITH_PERMISSIONS}
       FROM access_levels l
      WHERE l.tenant_id = $1 AND l.id = $2 AND l.deleted_at IS NULL`,
    [tenantId, id],
  );
  return _row(rows[0]);
}

// How many accounts are on each level, so the screen can say what a
// change is about to affect before somebody makes it.
export async function counts(tenantId) {
  const { rows } = await query(
    `SELECT access_level AS key, count(*)::int AS held
       FROM users
      WHERE tenant_id = $1 AND deleted_at IS NULL
      GROUP BY access_level`,
    [tenantId],
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.held]));
}

// The level and its permissions are one decision, so they are written in
// one transaction. The same arrangement setAccess already uses, and for
// the same reason: a half applied permission change is a level nobody
// can reason about.
export async function create(tenantId, { key, name, description = null, permissions: wanted = [] }) {
  return tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO access_levels (tenant_id, key, name, description, position)
       VALUES ($1, $2, $3, $4,
               (SELECT coalesce(max(position), 0) + 1 FROM access_levels WHERE tenant_id = $1))
       RETURNING ${COLUMNS}`,
      [tenantId, key, name, description],
    );
    const level = rows[0];
    await writePermissions(client, tenantId, level.id, wanted);
    return findInTx(client, tenantId, level.id);
  });
}

export async function update(tenantId, id, version, patch) {
  return tx(async (client) => {
    const current = await findInTx(client, tenantId, id);
    if (!current) throw new NotFoundError('access level');

    const sets = [];
    const values = [tenantId, id, version];
    for (const field of ['name', 'description']) {
      if (patch[field] !== undefined) {
        values.push(patch[field]);
        sets.push(`${field} = $${values.length}`);
      }
    }
    // The key is the join to Entra and to every user row holding it.
    // Changing it is not a rename, it is a migration, and it is not
    // offered here.
    sets.push('updated_at = now()', 'version = version + 1');

    const { rows } = await client.query(
      `UPDATE access_levels SET ${sets.join(', ')}
        WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        RETURNING id`,
      values,
    );
    if (rows.length === 0) throw new ConflictError('access level');

    if (patch.permissions !== undefined) {
      if (current.key === permissions.ADMIN_KEY) {
        throw new ConflictError('the administrator level holds everything and cannot be narrowed');
      }
      await writePermissions(client, tenantId, id, patch.permissions);
    }
    return findInTx(client, tenantId, id);
  });
}

export async function remove(tenantId, id, version) {
  return tx(async (client) => {
    const current = await findInTx(client, tenantId, id);
    if (!current) throw new NotFoundError('access level');
    if (current.builtIn) {
      throw new ConflictError('Administrator and Member cannot be removed');
    }
    // No foreign key to lean on, so the check is here. A level somebody
    // holds cannot go: the alternative is an account pointing at nothing,
    // which fails closed and locks a real person out with no explanation.
    const { rows: held } = await client.query(
      `SELECT count(*)::int AS n FROM users
        WHERE tenant_id = $1 AND access_level = $2 AND deleted_at IS NULL`,
      [tenantId, current.key],
    );
    if (held[0].n > 0) {
      throw new ConflictError(
        `${held[0].n} account${held[0].n === 1 ? '' : 's'} still on this level`,
      );
    }
    const { rows } = await client.query(
      `UPDATE access_levels SET deleted_at = now(), version = version + 1
        WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        RETURNING id`,
      [tenantId, id, version],
    );
    if (rows.length === 0) throw new ConflictError('access level');
    return true;
  });
}

async function writePermissions(client, tenantId, levelId, wanted) {
  const keep = permissions.clean(wanted);
  await client.query('DELETE FROM access_level_permissions WHERE level_id = $1', [levelId]);
  if (keep.length === 0) return;
  await client.query(
    `INSERT INTO access_level_permissions (tenant_id, level_id, permission)
     SELECT $1, $2, unnest($3::text[])`,
    [tenantId, levelId, keep],
  );
}

async function findInTx(client, tenantId, id) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS.split(',').map((c) => `l.${c.trim()}`).join(', ')}, ${WITH_PERMISSIONS}
       FROM access_levels l
      WHERE l.tenant_id = $1 AND l.id = $2 AND l.deleted_at IS NULL`,
    [tenantId, id],
  );
  return _row(rows[0]);
}
