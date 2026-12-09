-- Three more ways to name somebody on the RACI, and the field the third
-- one reads.
--
-- Glyn, 09/12/2026: "I need ability to select multiple teams, roles etc as
-- it could be leader of a team... I also need to add options for the
-- clients account manager which will sync from Halo or added manually. So,
-- i should say TAM is accountable etc." And: "I also need a field called
-- system owner on the systems. and this should also be able to be selected
-- as an option on our RACI."
--
-- Multiple parties needed nothing here: a responsibility is already one
-- row per party and the per team, per role and per user indexes already
-- carry kind, so naming four teams responsible has always been four rows.
-- That was a screen that asked once and saved once, and it is fixed in the
-- screen.
--
-- What did need a migration is the other half of his sentence. "The
-- client's account manager" and "the owner of NinjaRMM" are not a team, a
-- role or a person. They are a *position*: a slot whose occupant is
-- recorded somewhere else and changes without anybody touching the RACI.
-- Writing James Szabo into forty rows and then watching him hand over is
-- exactly the failure the role column was added to avoid, and an account
-- manager is more volatile than a role, not less.
--
-- So two more columns on responsibilities, each a different question:
--
--   relation          whoever holds this position for the client in hand
--   system_owner_id   whoever owns that system
--
-- Both resolve at read time, and both can resolve to nobody, which the
-- screen says out loud rather than drawing a blank.

-- --- who owns a system ------------------------------------------------------
--
-- A person, not a team. Systems already carry team_id, and that answers a
-- different question: area is whose part of Lindentech it belongs to, and
-- the owner is the one person who answers for the tool itself. Nullable,
-- because nobody has said yet for any of the fourteen and a default here
-- would be this migration making that claim on their behalf.

ALTER TABLE systems
  ADD COLUMN owner_user_id uuid REFERENCES users (id);

CREATE INDEX systems_owner_idx
  ON systems (owner_user_id)
  WHERE deleted_at IS NULL;

-- --- a position can be accountable ------------------------------------------

ALTER TABLE responsibilities
  ADD COLUMN relation text;

ALTER TABLE responsibilities
  ADD COLUMN system_owner_id uuid REFERENCES systems (id);

-- Only the two positions a client actually has. Both are columns on
-- clients already: account_manager_user_id and tam_user_id, there since
-- migration 021. Nothing invented, and adding a third position later is a
-- line here and a line in src/domain/accountability.js.
ALTER TABLE responsibilities
  ADD CONSTRAINT responsibilities_relation_check
  CHECK (relation IS NULL OR relation IN ('account_manager', 'tam'));

ALTER TABLE responsibilities
  DROP CONSTRAINT responsibilities_who_check;

-- A row that names nobody is still not a row. Five ways to name somebody
-- now rather than three.
ALTER TABLE responsibilities
  ADD CONSTRAINT responsibilities_who_check
  CHECK (team_id IS NOT NULL OR user_id IS NOT NULL OR role_id IS NOT NULL
         OR relation IS NOT NULL OR system_owner_id IS NOT NULL);

-- The same position is not named twice on the same thing in the same
-- column, for the same reason the other three are not.
CREATE UNIQUE INDEX responsibilities_one_per_relation
  ON responsibilities (subject_type, subject_id, kind, relation)
  WHERE deleted_at IS NULL AND relation IS NOT NULL;

CREATE UNIQUE INDEX responsibilities_one_per_system_owner
  ON responsibilities (subject_type, subject_id, kind, system_owner_id)
  WHERE deleted_at IS NULL AND system_owner_id IS NOT NULL;

CREATE INDEX responsibilities_system_owner_idx
  ON responsibilities (system_owner_id)
  WHERE deleted_at IS NULL;

-- --- where the account manager comes from -----------------------------------
--
-- Halo carries it: a client record has accountmanagertech, which is an
-- agent id, and users already carry halo_agent_id from the agents import.
-- So the join is exact rather than a name match, and a client Halo has no
-- account manager for stays empty rather than being guessed at.
--
-- Halo has no equivalent for the TAM. That stays typed here, and the
-- screen says so rather than implying a sync that does not exist.
--
-- The house rule is the point of these three columns. Hand written beats
-- imported and imported never silently overwrites it, so what Halo says is
-- always written to its own column and only promoted to the live one while
-- nobody has typed over it. When the two differ, that is a conflict for a
-- person to settle and not an error.
--
--   account_manager_source        'hand' or 'halo', or null for never set
--   halo_account_manager_user_id  who Halo says, always
--   halo_account_manager_at       when Halo last said it

ALTER TABLE clients
  ADD COLUMN account_manager_source text;

ALTER TABLE clients
  ADD COLUMN halo_account_manager_user_id uuid REFERENCES users (id);

ALTER TABLE clients
  ADD COLUMN halo_account_manager_at timestamptz;

ALTER TABLE clients
  ADD CONSTRAINT clients_account_manager_source_check
  CHECK (account_manager_source IS NULL
         OR account_manager_source IN ('hand', 'halo'));

-- Anything already set was set by a person on the ownership screen, because
-- nothing has ever written this column but that screen. Saying so now keeps
-- the first Halo import from treating those as unclaimed and overwriting
-- them.
UPDATE clients
   SET account_manager_source = 'hand'
 WHERE account_manager_user_id IS NOT NULL
   AND account_manager_source IS NULL;
