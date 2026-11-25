-- A standard a system can answer.
--
-- standards.auto_source has said "this connector could answer it"
-- since migration 010, and assessment_items has carried
-- suggested_rating, suggested_reason and suggested_at since then too,
-- with the rating a person decides in a column of its own. That shape
-- is right and is not being changed.
--
-- What was missing is the rule. auto_source says WHICH system. It
-- does not say what to measure or what counts as met, and "Secure
-- Score greater than 50" is three things: a source, a signal and a
-- threshold.
--
-- See docs/STANDARDS_FROM_SYSTEMS.md.

CREATE TABLE standard_signals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  standard_id  uuid NOT NULL REFERENCES standards (id),

  -- The connector provider, matching connector_credentials.provider
  -- and client_links.source, so the three line up.
  source       text NOT NULL,
  -- What that system has declared it can measure, such as
  -- 'secureScore'. The catalogue lives in domain/standardSignals.js,
  -- because reading a value out of a stored reading is code.
  signal_key   text NOT NULL,

  -- How the measurement becomes a rating. One shape per signal type,
  -- and never a script:
  --
  --   number   { satisfactoryAtOrAbove, needsAttentionAtOrAbove }
  --            or the AtOrBelow pair where lower is better
  --   boolean  { whenTrue, whenFalse }
  --
  -- Two thresholds rather than one, because a standard has three
  -- ratings and a single comparison only gives two.
  rule         jsonb NOT NULL,

  created_by   uuid REFERENCES users (id),
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);

-- One signal per standard. Two systems answering one standard needs a
-- rule for when they disagree and there is no honest one, which is
-- the conclusion feature_sources reached as well.
CREATE UNIQUE INDEX standard_signals_one_per_standard
  ON standard_signals (tenant_id, standard_id)
  WHERE deleted_at IS NULL;


-- How the suggestion was reached, frozen onto the item.
--
-- assessment_items already freezes title, why, how_to_assess and
-- weight, so that editing a standard in January does not rewrite what
-- November's assessment said. A threshold is exactly the same kind of
-- thing: raising the Secure Score bar from 50 to 70 must not turn
-- last quarter's satisfactory into an at risk after the fact.
--
-- One column rather than four, because it is one statement: what was
-- measured, from where, against what, and when it was read.
--
--   { "source": "inforcer", "signalKey": "secureScore",
--     "value": 61, "readAt": "2026-11-25T02:00:00Z",
--     "rule": { "satisfactoryAtOrAbove": 50, "needsAttentionAtOrAbove": 30 } }

ALTER TABLE assessment_items ADD COLUMN suggested_signal jsonb;

COMMENT ON COLUMN assessment_items.suggested_signal IS
  'How a machine suggestion was reached: the source, the signal, the value, when it was read and the rule applied. NULL where the suggestion came from a plan inclusion or where there was none. Frozen, like weight_at_time, so a later change of threshold does not rewrite an old assessment.';
