// sessions. The cookie carries a signed id; everything about the session
// lives here, so revoking a row ends it immediately.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, user_id, auth_method,
  created_at, last_seen_at, expires_at, revoked_at, revoked_reason,
  ip, user_agent
`;

export async function create(tenantId, session) {
  const { id, userId, authMethod, expiresAt, ip = null, userAgent = null } = session;
  const { rows } = await query(
    `INSERT INTO sessions (id, tenant_id, user_id, auth_method, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${COLUMNS}`,
    [id, tenantId, userId, authMethod, expiresAt, ip, userAgent],
  );
  return camelKeys(rows[0]);
}

// Loaded on every request, so it fetches the user, and what their access
// level lets them do, in the same round trip. A permission check that
// cost a second query would be a permission check somebody optimised
// away.
export async function findLive(id) {
  const { rows } = await query(
    `SELECT s.id, s.tenant_id, s.user_id, s.auth_method,
            s.created_at, s.last_seen_at, s.expires_at, s.revoked_at, s.revoked_reason,
            u.email AS user_email, u.name AS user_name,
            u.access_level AS user_access_level, u.status AS user_status,
            u.client_access AS user_client_access,
            (SELECT coalesce(array_agg(p.permission), '{}')
               FROM access_levels l
               JOIN access_level_permissions p ON p.level_id = l.id
              WHERE l.tenant_id = u.tenant_id AND l.key = u.access_level
                AND l.deleted_at IS NULL) AS user_permissions
       FROM sessions s
       JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
      WHERE s.id = $1`,
    [id],
  );
  return camelKeys(rows[0]) ?? null;
}

// Touched at most once a minute so a busy screen does not write on every
// request just to move a timestamp a few seconds.
export async function touch(id, { everyMs = 60_000 } = {}) {
  await query(
    `UPDATE sessions
        SET last_seen_at = now()
      WHERE id = $1 AND revoked_at IS NULL
        AND last_seen_at < now() - ($2::bigint * interval '1 millisecond')`,
    [id, everyMs],
  );
}

export async function revoke(id, reason = 'signed out') {
  const { rows } = await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
      WHERE id = $1 AND revoked_at IS NULL
      RETURNING id`,
    [id, reason],
  );
  return rows.length > 0;
}

export async function revokeAllForUser(tenantId, userId, reason = 'revoked by administrator') {
  const { rows } = await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $3
      WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING id`,
    [tenantId, userId, reason],
  );
  return rows.length;
}

export async function listForUser(tenantId, userId, { limit = 20 } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM sessions
      WHERE tenant_id = $1 AND user_id = $2
      ORDER BY created_at DESC
      LIMIT $3`,
    [tenantId, userId, limit],
  );
  return rows.map(camelKeys);
}

// Expired rows are evidence for a while, then they are noise. The audit log
// is the long lived record, not this table.
export async function purgeExpired({ olderThanDays = 30 } = {}) {
  const { rowCount } = await query(
    `DELETE FROM sessions
      WHERE expires_at < now() - ($1::integer * interval '1 day')`,
    [olderThanDays],
  );
  return rowCount;
}
