-- Phase 6. Scheduled sync.
--
-- Every run writes a row, including the failures. At 3am the row is the only
-- witness, and a sync that fails silently is worse than one that does not
-- run, because the screens keep saying they are up to date.

CREATE TABLE sync_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  kind        text NOT NULL,

  -- 'schedule' or 'manual'. A manual run is never blocked by a scheduled
  -- one: somebody pressing Apply is not the thing this table protects
  -- against.
  trigger     text NOT NULL,

  -- The local date in the scheduled timezone, and the whole mechanism.
  -- NULL for a manual run, which is why the unique index below is partial.
  run_date    date,

  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome     text NOT NULL DEFAULT 'running',

  -- What was fetched and how many, never what came back.
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  error       text,

  -- Null for a scheduled run. Nobody is watching, which is the point.
  actor_user_id uuid REFERENCES users (id),

  created_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT sync_runs_trigger_check CHECK (trigger IN ('schedule', 'manual')),
  CONSTRAINT sync_runs_outcome_check CHECK (outcome IN ('running', 'ok', 'error', 'abandoned')),
  -- A scheduled run always belongs to a date. A manual one never does.
  CONSTRAINT sync_runs_run_date_check CHECK (
    (trigger = 'schedule' AND run_date IS NOT NULL)
    OR (trigger = 'manual' AND run_date IS NULL)
  )
);

-- THIS is what enforces once per day. Not the code.
--
-- App Service overlaps instances during a deploy, so for a few seconds there
-- are two of everything, including the scheduler. Both will wake, both will
-- decide it is time, and both will try to claim the day. Exactly one INSERT
-- wins. The loser gets zero rows back and goes back to sleep, which is the
-- correct behaviour rather than an error.
CREATE UNIQUE INDEX sync_runs_one_per_day
  ON sync_runs (tenant_id, kind, run_date)
  WHERE run_date IS NOT NULL;

CREATE INDEX sync_runs_recent_idx ON sync_runs (tenant_id, kind, started_at DESC);
CREATE INDEX sync_runs_running_idx ON sync_runs (tenant_id, started_at)
  WHERE outcome = 'running';
