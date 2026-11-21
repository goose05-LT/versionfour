-- Phase 5. What a client gets on top of their plan.
--
-- Every current plan says no to workstation setups. One client bought the
-- add-on. The matrix is right and the client is different, and both facts
-- have to survive.
--
-- Same shape as a standard's exception one level across: the plan matrix is
-- the standard, and a client stores a row here only where they differ. A
-- client on the plain plan stores nothing, so changing what a plan includes
-- reaches every client who has not decided otherwise, and nobody who has.
--
-- The screen shows the override **and** what the plan says, because the
-- interesting part of the row is that this client is different and why.

CREATE TABLE client_inclusions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  feature_id  uuid NOT NULL REFERENCES plan_features (id),

  -- What this client actually gets, whatever their plans say.
  included    text NOT NULL,

  -- Never optional. An add-on nobody can explain later is a billing argument
  -- waiting to happen, and an inclusion somebody quietly removed is worse.
  reason      text NOT NULL,
  -- Anything else worth knowing: when it started, what it costs, the quote
  -- reference. Shown on the row in place of the plan's detail line.
  note        text,

  decided_by  uuid REFERENCES users (id),
  decided_at  timestamptz NOT NULL DEFAULT now(),

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT client_inclusions_included_check
    CHECK (included IN ('yes', 'no', 'optional', 'addon', 'payg', 'quoted'))
);

CREATE UNIQUE INDEX client_inclusions_one_per_feature
  ON client_inclusions (client_id, feature_id)
  WHERE deleted_at IS NULL;

CREATE INDEX client_inclusions_feature_idx
  ON client_inclusions (feature_id)
  WHERE deleted_at IS NULL;
