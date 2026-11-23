-- A Halo team can be ignored outright, which is not the same as mapping to
-- nothing.
--
-- Migration 023 gave the map three states: no row at all is nobody having
-- decided, a row with a team is mapped, and a row with no team is "this
-- Halo team is not one of ours". That third one still matches the agents
-- in it and still lists them, which is right for Sales and wrong for
-- Derbarl Internal IT, whose members are a client's own IT staff and have
-- no business being in a list of Lindentech people at all.
--
-- So a fourth state. Ignored means the agents on that Halo team are not
-- matched, not counted and not listed. The row exists, so it is still a
-- decision somebody recorded rather than an absence.

ALTER TABLE halo_team_map
  ADD COLUMN ignored boolean NOT NULL DEFAULT false;

-- Mapped to a team and ignored are contradictory instructions. The
-- database is the only place that cannot be argued with.
ALTER TABLE halo_team_map
  ADD CONSTRAINT halo_team_map_ignored_check
  CHECK (NOT (ignored AND team_id IS NOT NULL));
