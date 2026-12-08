-- A run where everything failed was being recorded as a success.
--
-- Found on 08/12/2026, looking into an EasyDMARC 401. The nightly
-- domain authentication sync had this detail every night since at least
-- the 5th:
--
--   { organisations: 2, groups: 17, joined: 12, read: 0, failed: 12 }
--
-- Nothing read, everything failed, and the run row said `ok`. Three days
-- of a completely broken integration, drawn in the run history as three
-- healthy nights.
--
-- The service was not at fault: it writes `partial` to the audit log
-- already. The generic wrapper in sync/scheduler.js finished every run
-- row with a hardcoded 'ok' whenever the import returned without
-- throwing, and an import that catches its own per-client failures and
-- reports them in a count does exactly that. So the audit log and the
-- run history have been disagreeing, and the run history is the one
-- somebody actually looks at.
--
-- 'partial' is what the audit log already calls it. This lets the run
-- row say the same word, so the two cannot drift again.
--
-- Nothing is backfilled. The three nights already written say 'ok' and
-- will go on saying it: rewriting history to what we now think it should
-- have said is not something a migration gets to do, and the detail on
-- those rows has the counts in it for anyone who looks.

ALTER TABLE sync_runs DROP CONSTRAINT sync_runs_outcome_check;

ALTER TABLE sync_runs ADD CONSTRAINT sync_runs_outcome_check
  CHECK (outcome IN ('running', 'ok', 'partial', 'error', 'abandoned'));

COMMENT ON COLUMN sync_runs.outcome IS
  'running, ok, partial (it ran and some of it failed), error, abandoned';
