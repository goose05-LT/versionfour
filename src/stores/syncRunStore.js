// sync_runs. The witness.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, kind, trigger, run_date, started_at, finished_at,
  outcome, detail, error, actor_user_id, created_at
`;

// Tries to claim today's scheduled run. Returns the row if this process won
// and null if another one did.
//
// The ON CONFLICT is doing the real work here. Two instances racing is the
// normal case during a deploy, not an edge case, and the loser getting
// nothing back is the correct outcome rather than an error to report.
export async function claimScheduledRun(tenantId, kind, runDate) {
  const { rows } = await query(
    `INSERT INTO sync_runs (tenant_id, kind, trigger, run_date, outcome)
     VALUES ($1, $2, 'schedule', $3, 'running')
     ON CONFLICT (tenant_id, kind, run_date) WHERE run_date IS NOT NULL
     DO NOTHING
     RETURNING ${COLUMNS}`,
    [tenantId, kind, runDate],
  );
  return camelKeys(rows[0]) ?? null;
}

// A manual run is never blocked by a scheduled one, and never blocks it.
export async function startManualRun(tenantId, kind, actorUserId) {
  const { rows } = await query(
    `INSERT INTO sync_runs (tenant_id, kind, trigger, outcome, actor_user_id)
     VALUES ($1, $2, 'manual', 'running', $3)
     RETURNING ${COLUMNS}`,
    [tenantId, kind, actorUserId],
  );
  return camelKeys(rows[0]);
}

export async function finish(id, { outcome, detail = {}, error = null }) {
  const { rows } = await query(
    `UPDATE sync_runs
        SET outcome = $2, detail = $3, error = $4, finished_at = now()
      WHERE id = $1
      RETURNING ${COLUMNS}`,
    [id, outcome, JSON.stringify(detail ?? {}), error === null ? null : String(error).slice(0, 2000)],
  );
  return camelKeys(rows[0]) ?? null;
}

// A row left in "running" is a process that died partway. Called on boot and
// before each attempt, because otherwise that day can never be claimed again
// and the sync stops silently, which is the exact failure this table exists
// to make visible.
export async function releaseStale(tenantId, { staleAfterMs = 2 * 60 * 60 * 1000 } = {}) {
  const { rows } = await query(
    `UPDATE sync_runs
        SET outcome = 'abandoned', finished_at = now(),
            error = 'the process stopped before this run finished'
      WHERE tenant_id = $1 AND outcome = 'running'
        AND started_at < now() - ($2::bigint * interval '1 millisecond')
      RETURNING id, kind, run_date`,
    [tenantId, staleAfterMs],
  );
  return rows.map(camelKeys);
}

// An abandoned day has to become claimable again, or one crash stops the
// sync forever. The row is kept as evidence and loses its claim on the date.
export async function releaseAbandonedDate(tenantId, kind, runDate) {
  const { rowCount } = await query(
    `UPDATE sync_runs SET run_date = NULL, trigger = 'manual'
      WHERE tenant_id = $1 AND kind = $2 AND run_date = $3 AND outcome = 'abandoned'`,
    [tenantId, kind, runDate],
  );
  return rowCount;
}

export async function lastRun(tenantId, kind, { trigger = null } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM sync_runs
      WHERE tenant_id = $1 AND kind = $2 AND ($3::text IS NULL OR trigger = $3)
      ORDER BY started_at DESC
      LIMIT 1`,
    [tenantId, kind, trigger],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function list(tenantId, { kind = null, limit = 30 } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM sync_runs
      WHERE tenant_id = $1 AND ($2::text IS NULL OR kind = $2)
      ORDER BY started_at DESC
      LIMIT $3`,
    [tenantId, kind, Math.min(Math.max(Number(limit) || 30, 1), 200)],
  );
  return rows.map(camelKeys);
}

export async function isRunning(tenantId, kind) {
  const { rows } = await query(
    `SELECT 1 FROM sync_runs WHERE tenant_id = $1 AND kind = $2 AND outcome = 'running' LIMIT 1`,
    [tenantId, kind],
  );
  return rows.length > 0;
}
