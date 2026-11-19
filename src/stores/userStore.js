// users. Administrators pre-create rows here; nothing in the sign in path
// inserts one.

import { query, camelKeys, ConflictError, NotFoundError } from '../db.js';

const COLUMNS = `
  id, tenant_id, email, name, role, status, entra_oid,
  password_hash, totp_secret, totp_confirmed_at,
  last_login_at, last_login_method,
  version, created_at, updated_at, deleted_at
`;

const UPDATABLE = [
  'email', 'name', 'role', 'status',
  'password_hash', 'totp_secret', 'totp_confirmed_at', 'entra_oid',
];

function snakeCase(key) {
  return key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
}

// What leaves the server for a browser. password_hash and totp_secret are
// not in it, and never are.
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    hasTotp: Boolean(user.totpSecret && user.totpConfirmedAt),
    ssoLinked: Boolean(user.entraOid),
    lastLoginAt: user.lastLoginAt,
    lastLoginMethod: user.lastLoginMethod,
    // Goes back with an edit so the server can refuse a stale one.
    version: user.version,
  };
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM users WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function findByEmail(tenantId, email) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM users
      WHERE tenant_id = $1 AND lower(email) = lower($2) AND deleted_at IS NULL`,
    [tenantId, email],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function findByEntraOid(tenantId, oid) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM users
      WHERE tenant_id = $1 AND entra_oid = $2 AND deleted_at IS NULL`,
    [tenantId, oid],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function list(tenantId, { includeSuspended = true } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM users
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND ($2::boolean OR status = 'active')
      ORDER BY lower(name)`,
    [tenantId, includeSuspended],
  );
  return rows.map(camelKeys);
}

export async function create(tenantId, user) {
  const {
    email, name, role = 'member', status = 'active',
    passwordHash = null, totpSecret = null, totpConfirmedAt = null,
  } = user;
  const { rows } = await query(
    `INSERT INTO users
       (tenant_id, email, name, role, status, password_hash, totp_secret, totp_confirmed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [
      tenantId, email.trim().toLowerCase(), name.trim(), role, status,
      passwordHash, totpSecret, totpConfirmedAt,
    ],
  );
  return camelKeys(rows[0]);
}

// Optimistic concurrency on anything two people can edit.
export async function update(tenantId, id, version, patch) {
  const sets = [];
  const params = [tenantId, id, version];
  for (const [key, value] of Object.entries(patch)) {
    const column = snakeCase(key);
    if (!UPDATABLE.includes(column)) continue;
    params.push(value);
    sets.push(column + ' = $' + params.length);
  }
  if (sets.length === 0) {
    const current = await findById(tenantId, id);
    if (!current) throw new NotFoundError('User not found');
    return current;
  }
  const { rows } = await query(
    `UPDATE users
        SET ${sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    params,
  );
  if (rows.length === 0) {
    const current = await findById(tenantId, id);
    if (!current) throw new NotFoundError('User not found');
    throw new ConflictError('This user was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

// Sign in bookkeeping. Deliberately not version checked: two sign ins racing
// is not a conflict a person needs to resolve.
export async function recordLogin(tenantId, id, { method, entraOid = null }) {
  const { rows } = await query(
    `UPDATE users
        SET last_login_at = now(),
            last_login_method = $3,
            entra_oid = COALESCE($4, entra_oid),
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, method, entraOid],
  );
  return camelKeys(rows[0]) ?? null;
}

// Nothing is hard deleted.
export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE users SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (rows.length === 0) throw new ConflictError('User was changed or is already deleted');
  return true;
}
