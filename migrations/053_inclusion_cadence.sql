-- How often, as well as whether.
--
-- Glyn, 07/12/2026, asked for "a period selector i.e. Monthly, quarterly,
-- 6monthl yearly" on an inclusion. Two of the twelve questions raised
-- against the operations guide turn out to be the same problem, and this is
-- the answer to both.
--
-- Restore testing is sold annually on the entry plan and quarterly above
-- it. Security review is sold annually, six monthly and quarterly across
-- the three plans. In both cases it is one service at three intensities,
-- and the matrix could not say so: a cell held yes, no, optional, addon,
-- payg, quoted or project, and none of those is "four times a year".
--
-- The alternatives were both bad. Put the frequency in the inclusion name
-- and Annual Restore Testing and Quarterly Restore Testing become separate
-- rows, which is how a twelve row matrix becomes a forty row one. Leave it
-- out and the matrix is true and useless.
--
-- So the cell carries it, because the cell is already the plan and the
-- inclusion together, and that is exactly the grain the answer has.
--
--   the matrix says whether
--   the cadence says how often
--   the datasheet, when it is built, says whether it happened
--
-- Deliberately not a flag on plan_features saying "this one is periodic".
-- An inclusion is periodic because somebody set a cadence on it, which is
-- derived rather than typed, and derived cannot drift out of step with the
-- thing it describes.
--
-- Deliberately not on client_inclusions either. A client override today
-- answers whether, and nobody has asked for a client on a different
-- cadence from their plan. When somebody does, it is the same column again.

ALTER TABLE plan_feature_values ADD COLUMN cadence text;

ALTER TABLE plan_feature_values
  ADD CONSTRAINT plan_feature_values_cadence_check CHECK (
    cadence IS NULL OR cadence IN ('monthly', 'quarterly', 'six_monthly', 'yearly')
  );
