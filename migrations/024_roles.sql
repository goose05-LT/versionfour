-- Roles, which are not teams, and both lists emptied so the real ones can
-- be typed.
--
-- Migration 021 turned onboarding_roles into `teams` and said that list was
-- "already a list of teams rather than anything specific to onboarding".
-- Half right. It was a list of two different things wearing one name:
--
--   Service Desk, Security, Billing   groups of people
--   Account Manager, TAM, Engineer    jobs a person holds
--
-- A Technical Account Manager is not a team. A team is Service Desk |
-- Corporate, and a role is Patching Coordinator, held by a person. Both can
-- be accountable for something and they answer different questions: a team
-- answers "whose area is this", a role answers "whose job is this".
--
-- Nothing anywhere referenced the seven seeded rows: zero responsibilities,
-- zero onboarding steps, zero clients with a team, an account manager or a
-- TAM. So this is the cheap morning to separate them and an expensive one
-- in a month. Both lists are emptied at the bottom of this file rather than
-- split by guesswork, because which of the seven was which is Lindentech's
-- decision and a guess in a migration is indistinguishable later from a
-- decision somebody took.

CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  description text,
  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX roles_key
  ON roles (tenant_id, key)
  WHERE deleted_at IS NULL;

-- --- who holds a role --------------------------------------------------------
--
-- "Patching Coordinator, assigned to someone". A person holds as many roles
-- as they hold, and a role can be held by more than one person: there are
-- two account managers and that is not a conflict.
--
-- A team is the other half of the answer and lives on the person
-- (`users.team_id`), because somebody is in one team and holds several
-- roles. That asymmetry is real rather than an oversight.

CREATE TABLE user_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  user_id     uuid NOT NULL REFERENCES users (id),
  role_id     uuid NOT NULL REFERENCES roles (id),
  note        text,

  created_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX user_roles_one
  ON user_roles (user_id, role_id)
  WHERE deleted_at IS NULL;

CREATE INDEX user_roles_role_idx
  ON user_roles (role_id)
  WHERE deleted_at IS NULL;

-- --- a role can be accountable ----------------------------------------------

ALTER TABLE responsibilities
  ADD COLUMN role_id uuid REFERENCES roles (id);

ALTER TABLE responsibilities
  DROP CONSTRAINT responsibilities_who_check;

-- A row that names nobody is still not a row. It now has three ways to name
-- somebody instead of two.
ALTER TABLE responsibilities
  ADD CONSTRAINT responsibilities_who_check
  CHECK (team_id IS NOT NULL OR user_id IS NOT NULL OR role_id IS NOT NULL);

CREATE UNIQUE INDEX responsibilities_one_per_role
  ON responsibilities (subject_type, subject_id, kind, role_id)
  WHERE deleted_at IS NULL AND role_id IS NOT NULL;

CREATE INDEX responsibilities_role_idx
  ON responsibilities (role_id)
  WHERE deleted_at IS NULL;

-- --- the onboarding column that was called role_id and was not one ----------
--
-- Migration 021 repointed onboarding_template_steps.role_id at teams and
-- left the name alone. That was survivable while roles did not exist. Now
-- that they do, a column called role_id holding a team id is a trap set for
-- whoever reads this next, so it is renamed and a real one goes in beside it.

ALTER TABLE onboarding_template_steps
  RENAME CONSTRAINT onboarding_template_steps_role_id_fkey
  TO onboarding_template_steps_team_id_fkey;
ALTER TABLE onboarding_template_steps
  RENAME COLUMN role_id TO team_id;
ALTER TABLE onboarding_template_steps
  ADD COLUMN role_id uuid REFERENCES roles (id);

ALTER TABLE client_onboarding_steps
  RENAME CONSTRAINT client_onboarding_steps_role_id_fkey
  TO client_onboarding_steps_team_id_fkey;
ALTER TABLE client_onboarding_steps
  RENAME COLUMN role_id TO team_id;
ALTER TABLE client_onboarding_steps
  ADD COLUMN role_id uuid REFERENCES roles (id);

-- --- both lists start empty --------------------------------------------------
--
-- Soft deleted, like everything else here, so the seven are still readable
-- in the table if anybody ever asks what was there. The unique index on key
-- is qualified with `deleted_at IS NULL`, so "security" can be created again
-- tomorrow as a team that somebody actually chose.

UPDATE teams
   SET deleted_at = now(), updated_at = now()
 WHERE deleted_at IS NULL;
