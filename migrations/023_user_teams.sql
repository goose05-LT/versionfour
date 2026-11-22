-- A team on a user, and the map from Halo's team names to ours.
--
-- Migration 021 gave clients a team and gave standards, processes and
-- onboarding steps an accountable team. It never gave a team to the people.
-- "Who is on the Security team" was a question the product could ask of a
-- client and not of itself.
--
-- Two ways in, and they are deliberately different facts:
--
--   hand   an administrator chose it here
--   halo   it came from the agent record in HaloPSA
--
-- `team_source` keeps them apart because hand written beats imported and
-- imported never silently overwrites it. A sync that finds a different team
-- for somebody an administrator placed by hand raises it and leaves it
-- alone. The alternative is somebody's accountability changing overnight
-- because a Halo team got renamed.

ALTER TABLE users
  ADD COLUMN team_id        uuid REFERENCES teams (id),
  ADD COLUMN job_title      text,
  -- The agent record this user was matched to, and what Halo calls their
  -- team in its own words. Keeping Halo's spelling means the screen can say
  -- where a team came from rather than only what it was turned into.
  ADD COLUMN halo_agent_id  integer,
  ADD COLUMN halo_team_name text,
  -- Halo's `ad` field: the Entra UPN it already knows. This is the join for
  -- the Microsoft 365 sync when that is built, written down now because it
  -- costs nothing to carry and a great deal to go back for.
  ADD COLUMN halo_upn       text,
  ADD COLUMN team_source    text NOT NULL DEFAULT 'hand',
  -- Never synced and synced a long time ago are different facts, and
  -- neither of them is "up to date".
  ADD COLUMN last_synced_at timestamptz;

ALTER TABLE users
  ADD CONSTRAINT users_team_source_check CHECK (team_source IN ('hand', 'halo'));

CREATE INDEX users_team_idx
  ON users (tenant_id, team_id)
  WHERE deleted_at IS NULL AND team_id IS NOT NULL;

-- One agent is one person. Two users claiming the same agent means the match
-- was wrong, and the database is the only place that cannot be argued with.
CREATE UNIQUE INDEX users_halo_agent_key
  ON users (tenant_id, halo_agent_id)
  WHERE deleted_at IS NULL AND halo_agent_id IS NOT NULL;

-- --- the map ----------------------------------------------------------------
--
-- Halo has sixteen team names in use and VersionFour has seven. They are not
-- the same list and they are not meant to be: Halo's teams are how tickets
-- are routed, ours are who is accountable for a standard. Six Halo teams
-- ("Service Desk | Corporate", "| Enterprise", "| Level 1", "| Level 2",
-- "Service Desk Leaders", "Triage") are one team here.
--
-- So the join is a map an administrator fills in, the same shape as the
-- agreement-to-plan map that already exists, and for the same reason: the
-- translation is a business decision, it changes, and a guess made in a
-- migration would be indistinguishable later from a decision somebody took.
--
-- A row with a null team_id is a deliberate "this one maps to nothing", which
-- is not the same as a Halo team nobody has looked at yet. The screen draws
-- those two differently.

CREATE TABLE halo_team_map (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),

  halo_team_name  text NOT NULL,
  team_id         uuid REFERENCES teams (id),
  note            text,

  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

CREATE UNIQUE INDEX halo_team_map_name_key
  ON halo_team_map (tenant_id, lower(halo_team_name))
  WHERE deleted_at IS NULL;

CREATE INDEX halo_team_map_team_idx
  ON halo_team_map (tenant_id, team_id)
  WHERE deleted_at IS NULL;

-- Nothing is seeded. Every mapping here is somebody's decision, recorded.
