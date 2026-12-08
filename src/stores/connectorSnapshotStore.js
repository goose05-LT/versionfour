// What a vendor last said, held so that opening a screen does not mean
// waiting on somebody else's API.
//
// One row per tenant per connector, replaced each read. See migration 059
// for why this is not a history and why ok and error are columns.

import { query, camelKeys } from '../db.js';

const COLUMNS = 'id, tenant_id, kind, provider, fetched_at, ok, error, payload, created_at, updated_at';

export async function get(tenantId, kind, provider) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM connector_snapshots
      WHERE tenant_id = $1 AND kind = $2 AND provider = $3`,
    [tenantId, kind, provider],
  );
  return camelKeys(rows[0]) ?? null;
}

// Replace the answer for one connector.
//
// A failed read is stored too, and that is the point rather than an
// oversight. "We asked Synergy an hour ago and they would not answer" is
// something the screen has to be able to say, and a store that only kept
// successes would quietly leave yesterday's good answer on screen with no
// sign that today's attempt failed.
//
// A failed read never overwrites a good payload. The last answer we had
// is still the last answer we had, and the screen draws it with its own
// fetched-at beside the failure, so nobody reads stale data as fresh.
export async function put(tenantId, kind, provider, { ok = false, error = null, payload = null } = {}) {
  // A failed read with nothing already stored writes no row at all.
  //
  // The row would have a fetched_at and no answer behind it, and the
  // screen reads a fetched_at as "this is when we got what you are
  // looking at". So a connector that has never worked would say "last
  // read failed, showing the answer from just now" over an empty page,
  // when the truth is that nobody has ever got an answer out of it.
  // Never read stays never read until a read works.
  if (!ok) {
    const existing = await get(tenantId, kind, provider);
    if (!existing) return null;
  }

  const { rows } = await query(
    `INSERT INTO connector_snapshots (tenant_id, kind, provider, fetched_at, ok, error, payload)
     VALUES ($1, $2, $3, now(), $4, $5::jsonb, COALESCE($6::jsonb, '{}'::jsonb))
     ON CONFLICT (tenant_id, kind, provider) DO UPDATE
        SET ok = EXCLUDED.ok,
            error = EXCLUDED.error,
            -- Only a read that worked replaces what we hold.
            payload = CASE WHEN EXCLUDED.ok THEN EXCLUDED.payload
                           ELSE connector_snapshots.payload END,
            fetched_at = CASE WHEN EXCLUDED.ok THEN EXCLUDED.fetched_at
                              ELSE connector_snapshots.fetched_at END,
            updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, kind, provider, Boolean(ok),
      error === null ? null : JSON.stringify(error),
      payload === null ? null : JSON.stringify(payload),
    ],
  );
  return camelKeys(rows[0]);
}

export async function forget(tenantId, kind, provider) {
  const { rowCount } = await query(
    'DELETE FROM connector_snapshots WHERE tenant_id = $1 AND kind = $2 AND provider = $3',
    [tenantId, kind, provider],
  );
  return rowCount;
}
