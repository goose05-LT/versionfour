-- Whether we are actually doing it.
--
-- Glyn, 07/12/2026: "a datasheet on what we do and is it being done type
-- thing. Example would be are we doing quarterly security meetings? Are we
-- doing patching and is it confirmed. Are we doing DR testing etc."
--
-- VersionFour could already answer what we sold them. It could not answer
-- whether we are doing it, and those are two different facts. The plan
-- matrix says MSP Complete includes a security review every six months. It
-- says nothing about whether this client has had one, or ever. A client
-- could be eighteen months in with four reviews unheld and every screen
-- would still show a tick.
--
-- That is "absent is not empty" applied to a promise instead of a field.
--
-- --- what is deliberately NOT here ----------------------------------------
--
-- No commitments catalogue table. A commitment is "for this plan, this
-- inclusion, this often", and that is exactly a row of plan_feature_values
-- with a cadence on it, which migration 053 put there. A second table
-- saying the same thing is a second table to drift.
--
-- No client_commitments table either. Which clients owe which commitments
-- is read off the plan matrix through client_plans. Derived, never typed,
-- so moving a client between plans changes their record with them. That is
-- the only way it stays true.
--
-- So the only new table is the record of things that happened.
--
-- --- the three facts that have to stay apart ------------------------------
--
-- 1. "We said we would" and "we did" are different facts, and a screen
--    showing one must never look like the other.
--
-- 2. A commitment with nothing recorded is not one we failed. It is one we
--    cannot prove. Three states, not two: done, overdue, and nothing
--    recorded. The third is the honest default and is where every row
--    starts on day one.
--
-- 3. How we know matters as much as whether. Three grades, counted
--    separately and never added together:
--
--      measured   a connector read it from the system that knows
--      evidenced  a person did it and left an artefact that exists
--      asserted   somebody ticked a box, and nothing else
--
--    A datasheet reading "92% of commitments met" where sixty of them are
--    ticks is exactly the lie this product exists to prevent. There is no
--    single percentage anywhere in this feature.
--
-- The grade stored is what it actually was, never what it was meant to be.
-- A commitment whose evidence rule says measured, which somebody ticked by
-- hand, is recorded as asserted. Storing the intention would hide the gap.

-- --- how late is late -----------------------------------------------------
--
-- Nullable, because a sensible default falls out of the cadence itself and
-- is computed in domain/commitments.js. This column exists for the cases
-- where Lindentech means something different, and null means "nobody has
-- said, use the default" rather than "no grace".
ALTER TABLE plan_feature_values ADD COLUMN grace_days integer;

ALTER TABLE plan_feature_values
  ADD CONSTRAINT plan_feature_values_grace_check CHECK (
    grace_days IS NULL OR (grace_days >= 0 AND grace_days <= 365)
  );

-- --- it happened, and this is how we know ---------------------------------

CREATE TABLE commitment_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  -- The inclusion, not the cell. A client moving plan keeps the history of
  -- what was done for them, which is the question somebody will ask.
  feature_id  uuid NOT NULL REFERENCES plan_features (id),

  -- Which period this closes off. Stored rather than derived from the date,
  -- because a review held three days late still belongs to the quarter it
  -- was owed in, and pretending otherwise would quietly hide every slip.
  period_start date NOT NULL,
  period_end   date NOT NULL,

  grade       text NOT NULL,
  -- For a measured one: the number and what it counts. "98", "per cent of
  -- devices". Text rather than numeric because a vendor reports what it
  -- reports, and rounding somebody else's number is inventing one.
  value       text,
  unit        text,

  -- The artefact. At least one of these is what separates evidenced from
  -- asserted, and the check below enforces it rather than trusting a form.
  ticket_ref  text,
  document_id uuid REFERENCES documents (id),
  link_url    text,

  note        text,
  source      text NOT NULL DEFAULT 'hand',
  -- Who said so. Null for a connector, which has no person behind it.
  confirmed_by uuid REFERENCES users (id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  -- When the connector read it. Null for anything a person recorded.
  -- "Not synced is not up to date" applies to a commitment as much as to
  -- an asset, so the screen can say when, or say that nobody knows.
  fetched_at  timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT commitment_events_grade_check
    CHECK (grade IN ('measured', 'evidenced', 'asserted')),
  CONSTRAINT commitment_events_source_check
    CHECK (source IN ('connector', 'hand')),
  CONSTRAINT commitment_events_period_check
    CHECK (period_end >= period_start),
  -- Evidenced means an artefact exists. Without one it is an assertion,
  -- and the grade has to say so.
  CONSTRAINT commitment_events_evidence_check CHECK (
    grade <> 'evidenced'
    OR ticket_ref IS NOT NULL OR document_id IS NOT NULL OR link_url IS NOT NULL
  ),
  -- Measured means a system read a value. Without one there is nothing
  -- measured.
  CONSTRAINT commitment_events_measured_check CHECK (
    grade <> 'measured' OR value IS NOT NULL
  )
);

-- One event per commitment per period. A second confirmation of the same
-- quarter is a correction of the first, not another review held.
CREATE UNIQUE INDEX commitment_events_one_per_period
  ON commitment_events (client_id, feature_id, period_start)
  WHERE deleted_at IS NULL;

-- The datasheet reads everything for one client at once.
CREATE INDEX commitment_events_client_idx
  ON commitment_events (tenant_id, client_id, period_end DESC)
  WHERE deleted_at IS NULL;

-- The cross-client "what is due" list reads by inclusion and period.
CREATE INDEX commitment_events_feature_idx
  ON commitment_events (tenant_id, feature_id, period_end DESC)
  WHERE deleted_at IS NULL;
