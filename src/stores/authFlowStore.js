// auth_flows and login_challenges: the two short lived rows that hold a sign
// in together while it is half finished.
//
// They live in the database rather than a cookie so a callback cannot be
// replayed, and so the App Service instance that finishes a flow need not be
// the one that started it. During a deploy there are two of everything.

import { query, camelKeys } from '../db.js';

// Consumed on first use. A second callback with the same state finds nothing.
export async function createFlow(tenantId, flow) {
  const { state, nonce, codeVerifier, redirectTo = null, ttlSeconds = 600, ip = null } = flow;
  const { rows } = await query(
    `INSERT INTO auth_flows (state, tenant_id, nonce, code_verifier, redirect_to, expires_at, ip)
     VALUES ($1, $2, $3, $4, $5, now() + ($6::integer * interval '1 second'), $7)
     RETURNING state, tenant_id, nonce, code_verifier, redirect_to, created_at, expires_at, ip`,
    [state, tenantId, nonce, codeVerifier, redirectTo, ttlSeconds, ip],
  );
  return camelKeys(rows[0]);
}

export async function consumeFlow(state) {
  const { rows } = await query(
    `UPDATE auth_flows SET consumed_at = now()
      WHERE state = $1 AND consumed_at IS NULL AND expires_at > now()
      RETURNING state, tenant_id, nonce, code_verifier, redirect_to, created_at, expires_at, ip`,
    [state],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function createChallenge(tenantId, challenge) {
  const { id, userId, ttlSeconds = 300, ip = null } = challenge;
  const { rows } = await query(
    `INSERT INTO login_challenges (id, tenant_id, user_id, expires_at, ip)
     VALUES ($1, $2, $3, now() + ($4::integer * interval '1 second'), $5)
     RETURNING id, tenant_id, user_id, attempts, created_at, expires_at, ip`,
    [id, tenantId, userId, ttlSeconds, ip],
  );
  return camelKeys(rows[0]);
}

export async function findChallenge(id) {
  const { rows } = await query(
    `SELECT id, tenant_id, user_id, attempts, created_at, expires_at, consumed_at, ip
       FROM login_challenges
      WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()`,
    [id],
  );
  return camelKeys(rows[0]) ?? null;
}

// The counter is incremented before the code is checked, so a crash between
// the two costs an attempt rather than granting a free one.
export async function recordChallengeAttempt(id, { maxAttempts = 5 } = {}) {
  const { rows } = await query(
    `UPDATE login_challenges SET attempts = attempts + 1
      WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
      RETURNING id, attempts`,
    [id],
  );
  if (rows.length === 0) return { ok: false, attempts: null, exhausted: false };
  const attempts = rows[0].attempts;
  if (attempts > maxAttempts) {
    await consumeChallenge(id);
    return { ok: false, attempts, exhausted: true };
  }
  return { ok: true, attempts, exhausted: false };
}

export async function consumeChallenge(id) {
  const { rows } = await query(
    `UPDATE login_challenges SET consumed_at = now()
      WHERE id = $1 AND consumed_at IS NULL
      RETURNING id, tenant_id, user_id`,
    [id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function purgeExpired() {
  const flows = await query('DELETE FROM auth_flows WHERE expires_at < now()');
  const challenges = await query('DELETE FROM login_challenges WHERE expires_at < now()');
  return { flows: flows.rowCount, challenges: challenges.rowCount };
}
