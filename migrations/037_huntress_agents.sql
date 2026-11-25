-- The machines, not just the counts.
--
-- huntress_coverage already says whether a client runs EDR and how
-- many agents Huntress bills them for. What it cannot say is WHICH
-- machine has no agent on it, and that is the question somebody
-- actually has at 2am.
--
-- GET /v1/agents takes organization_id as an OPTIONAL filter, so one
-- paged sweep at 500 a page covers every machine in the account and
-- is split by organisation afterwards. A handful of calls for the
-- whole estate rather than one per client, the same shape the
-- EasyDMARC sync ended up in.
--
-- On this table rather than a new one: it is one row per client for
-- one vendor either way, and two tables would mean two things to
-- forget to delete when a client is unjoined.

ALTER TABLE huntress_coverage ADD COLUMN agents jsonb;
ALTER TABLE huntress_coverage ADD COLUMN agents_fetched_at timestamptz;

COMMENT ON COLUMN huntress_coverage.agents IS
  'One entry per machine Huntress reports for this client, shaped by domain/huntressAgents.js. NULL means the agent sweep has not run, which is not the same as an empty array: that would mean Huntress reports no machines for them.';

COMMENT ON COLUMN huntress_coverage.unresponsive_agents_count IS
  'Huntress own rollup, from actual_usages. The agents column is the per machine detail and is counted separately. Where the two disagree the detail is what a person can act on, but neither is corrected to match the other.';
