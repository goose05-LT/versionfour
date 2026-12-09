// users. Administrators pre-create rows here; nothing in the sign in path
// inserts one.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';
import { describe, normalise } from '../domain/entitlement.js';

const COLUMNS = `
  id, tenant_id, email, name, access_level, status, entra_oid,
  password_hash, totp_secret, totp_confirmed_at,
  last_login_at, last_login_method,
  team_id, team_source, job_title,
  halo_agent_id, halo_team_name, halo_upn, last_synced_at,
  client_access,
  version, created_at, updated_at, deleted_at
`;

// team_source is in here, but the routes set it rather than taking it from a
// browser: an administrator saving a team makes it 'hand', the Halo sync
// makes it 'halo', and nothing else may claim either.
//
// client_access is deliberately NOT in here. The mode and the list of
// clients it refers to are one decision, and a patch that could set the
// mode without the list is a patch that can leave somebody on 'only'
// with yesterday's clients. It goes through setAccess, in a
// transaction, or it does not go at all.
const UPDATABLE = [
  'email', 'name', 'access_level', 'status',
  'password_hash', 'totp_secret', 'totp_confirmed_at', 'entra_oid',
  'team_id', 'team_source',
];

// The team name comes back with every read, so no screen has to go and fetch
// the list of teams to draw a person.
//
// So do the clients they have named, as one subselect rather than a
// second round trip per person. The administrator screen draws fourteen
// people and each of them has an answer to this.
const WITH_TEAM = `
  ${COLUMNS},
  (SELECT t.name FROM teams t WHERE t.id = users.team_id AND t.deleted_at IS NULL) AS team_name,
  (SELECT coalesce(array_agg(a.client_id::text), '{}')
     FROM user_client_access a WHERE a.user_id = users.id) AS access_client_ids
`;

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
    accessLevel: user.accessLevel,
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    hasTotp: Boolean(user.totpSecret && user.totpConfirmedAt),
    ssoLinked: Boolean(user.entraOid),
    lastLoginAt: user.lastLoginAt,
    lastLoginMethod: user.lastLoginMethod,
    teamId: user.teamId ?? null,
    teamName: user.teamName ?? null,
    // Who decided this team: an administrator here, or HaloPSA.
    teamSource: user.teamSource ?? 'hand',
    jobTitle: user.jobTitle ?? null,
    haloAgentId: user.haloAgentId ?? null,
    // What Halo calls their team, in Halo's own words, kept beside ours so a
    // screen can say where a team came from rather than only what it became.
    haloTeamName: user.haloTeamName ?? null,
    // Never synced is not the same as synced a long time ago, and neither of
    // them is up to date.
    lastSyncedAt: user.lastSyncedAt ?? null,
    // Which clients this person may see. The mode and the clients it
    // names travel together, because either one on its own says
    // nothing: "except" with no list is everybody, "only" with no list
    // is nobody, and they are the same two words.
    clientAccess: normalise({
      mode: user.clientAccess,
      clientIds: user.accessClientIds ?? [],
    }),
    // The sentence, written on the server. The browser could compose it
    // from the two fields above, and then there would be two copies of
    // the rule and one of them would be wrong first.
    clientAccessLabel: describe({
      mode: user.clientAccess,
      clientIds: user.accessClientIds ?? [],
    }),
    // Goes back with an edit so the server can refuse a stale one.
    version: user.version,
  };
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${WITH_TEAM} FROM users WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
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
    `SELECT ${WITH_TEAM} FROM users
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND ($2::boolean OR status = 'active')
      ORDER BY lower(name)`,
    [tenantId, includeSuspended],
  );
  return rows.map(camelKeys);
}

export async function create(tenantId, user) {
  const {
    email, name, accessLevel = 'member', status = 'active',
    passwordHash = null, totpSecret = null, totpConfirmedAt = null,
  } = user;
  const { rows } = await query(
    `INSERT INTO users
       (tenant_id, email, name, access_level, status, password_hash, totp_secret, totp_confirmed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [
      tenantId, email.trim().toLowerCase(), name.trim(), accessLevel, status,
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
      RETURNING ${WITH_TEAM}`,
    params,
  );
  if (rows.length === 0) {
    const current = await findById(tenantId, id);
    if (!current) throw new NotFoundError('User not found');
    throw new ConflictError('This user was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

// --- which clients they may see -------------------------------------------

// The clients somebody has named. Read on every request made by a person
// who is not on 'all', which is why it is this narrow: one index, one
// column, no join.
// Our people by the agent id Halo knows them as, so an import that reads
// a Halo agent id can land on a person here without matching on a name.
// Only the ones that have been matched: an agent nobody here corresponds
// to is absent from the map and the caller leaves that client alone.
export async function byHaloAgentId(tenantId) {
  const { rows } = await query(
    `SELECT id, halo_agent_id FROM users
      WHERE tenant_id = $1 AND deleted_at IS NULL AND halo_agent_id IS NOT NULL`,
    [tenantId],
  );
  return new Map(rows.map((r) => [r.halo_agent_id, r.id]));
}

export async function namedClients(tenantId, userId) {
  const { rows } = await query(
    `SELECT client_id FROM user_client_access
      WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId],
  );
  return rows.map((row) => row.client_id);
}

// The mode and the list are one decision, so they are written in one
// transaction. Setting the mode without the list is how somebody ends
// up on 'only' with yesterday's clients, which reads as a permission
// and behaves as a lockout.
//
// Version checked like every other edit here: two administrators on the
// same person at once is a conflict a person has to resolve.
export async function setAccess(tenantId, id, version, { mode, clientIds }) {
  const access = normalise({ mode, clientIds });
  return tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE users
          SET client_access = $4, version = version + 1, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        RETURNING id`,
      [tenantId, id, version, access.mode],
    );
    if (rows.length === 0) {
      const current = await findById(tenantId, id);
      if (!current) throw new NotFoundError('User not found');
      throw new ConflictError('This user was changed by somebody else. Reload and try again.');
    }

    // Replaced wholesale rather than diffed. The list is small, the
    // screen sends what it means, and a diff is a third place for the
    // same decision to be half applied.
    await client.query('DELETE FROM user_client_access WHERE user_id = $1', [id]);
    if (access.clientIds.length > 0) {
      await client.query(
        `INSERT INTO user_client_access (tenant_id, user_id, client_id)
         SELECT $1, $2, c.id FROM clients c
          WHERE c.tenant_id = $1 AND c.id = ANY($3::uuid[])
            AND c.deleted_at IS NULL AND NOT c.is_self`,
        [tenantId, id, access.clientIds],
      );
    }

    const { rows: after } = await client.query(
      `SELECT ${WITH_TEAM} FROM users WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
    return camelKeys(after[0]);
  });
}

// A deleted client deliberately leaves its row here. Nothing is hard
// deleted, so the clients row is still there and the reference is
// still valid, and a client that is restored comes back with the same
// people allowed to see it. Clearing the list on delete would mean an
// unarchive quietly handed it to everybody.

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

// What the Halo agent sync writes. Deliberately not version checked, like
// the sign in bookkeeping above: a sync and a person editing at the same
// moment is not a conflict anybody can resolve by reloading. The version is
// still bumped, so a browser holding the old copy is told when it next saves.
//
// `setsTeam` is a separate instruction from `teamId` on purpose. Recording
// what Halo says about somebody and changing who they are accountable to are
// two different acts, and the second one does not happen when an
// administrator set the team by hand.
export async function applyAgentMatch(tenantId, match) {
  const {
    userId, haloAgentId, haloTeamName = null, haloUpn = null,
    jobTitle = null, teamId = null, setsTeam = false,
  } = match;

  return tx(async (client) => {
    // One agent is one person. If an earlier run left this agent id on
    // somebody else, that link is wrong now and is cleared rather than
    // colliding with the unique index.
    await client.query(
      `UPDATE users SET halo_agent_id = NULL, updated_at = now()
        WHERE tenant_id = $1 AND halo_agent_id = $2 AND id <> $3 AND deleted_at IS NULL`,
      [tenantId, haloAgentId, userId],
    );

    const { rows } = await client.query(
      `UPDATE users
          SET halo_agent_id = $3,
              halo_team_name = $4,
              halo_upn = $5,
              job_title = $6,
              last_synced_at = now(),
              team_id = CASE WHEN $7::boolean THEN $8 ELSE team_id END,
              team_source = CASE WHEN $7::boolean THEN 'halo' ELSE team_source END,
              version = version + 1,
              updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING ${WITH_TEAM}`,
      [tenantId, userId, haloAgentId, haloTeamName, haloUpn, jobTitle, setsTeam, teamId],
    );
    if (rows.length === 0) throw new NotFoundError('User not found');
    return camelKeys(rows[0]);
  });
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
