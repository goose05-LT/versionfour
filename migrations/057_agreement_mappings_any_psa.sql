-- The agreement to plan map stops being a Halo table.
--
-- Glyn, 07/12/2026: "other msps might use connectwise etc so dont rely on
-- the psa for this. the mappings help." The mapping idea survives. What has
-- to go is the assumption that the PSA on the other end is Halo.
--
-- Three things were Halo shaped:
--
--   no provider        two PSAs connected at once would collide on the
--                      unique key, and a mapping could not say which system
--                      it was read from
--   integer keys       Halo numbers its contract types and agreement
--                      subtypes. ConnectWise numbers its agreement types
--                      too, but Autotask, Syncro and a self hosted PSA are
--                      free to use strings, and a column that has to be cast
--                      at every join is worse than one that is text
--                      everywhere. Same reasoning as client_links.external_id
--   the column names   agreement_type_id and agreement_subtype read as Halo's
--                      billingdescription and subtype, because that is what
--                      they were. type_key and subtype_key are what they are
--
-- The plan on a client was never the PSA's to own and still is not. It lives
-- in client_plans, a hand set plan beats an imported one, and this table only
-- ever says "an agreement that looks like this suggests that plan". Turning
-- the PSA off does not take a client's plan away.
--
-- Nothing is mapped in production yet, so the columns are renamed and
-- widened in place rather than carried across.

ALTER TABLE plan_agreement_mappings
  ADD COLUMN provider text NOT NULL DEFAULT 'halo';

COMMENT ON COLUMN plan_agreement_mappings.provider IS
  'The connector provider key the agreement was read from, matching '
  'connector_credentials.provider: halo today, connectwise or another PSA later.';

ALTER TABLE plan_agreement_mappings
  RENAME COLUMN agreement_type_id TO type_key;

ALTER TABLE plan_agreement_mappings
  RENAME COLUMN agreement_type TO type_name;

ALTER TABLE plan_agreement_mappings
  RENAME COLUMN agreement_subtype TO subtype_key;

ALTER TABLE plan_agreement_mappings
  RENAME COLUMN subtype_label TO subtype_name;

-- Dropped before the columns are widened, not after. The old index is
-- COALESCE(agreement_type_id, -1), so Postgres rebuilds it as part of the
-- type change and refuses: COALESCE types text and integer cannot be
-- matched. Widening a column with an expression index on it is not a
-- two-step job in either order except this one.
DROP INDEX plan_agreement_mappings_one_per_pair;

ALTER TABLE plan_agreement_mappings
  ALTER COLUMN type_key TYPE text USING type_key::text;

ALTER TABLE plan_agreement_mappings
  ALTER COLUMN subtype_key TYPE text USING subtype_key::text;

-- The name was NOT NULL from migration 015, when the name was the key. Since
-- 016 the key is the id and the name is whatever the PSA gave us, which for
-- an unnamed type is nothing. A mapping with no readable name is a real case
-- and the screen already says so.
ALTER TABLE plan_agreement_mappings
  ALTER COLUMN type_name DROP NOT NULL;

-- One plan per provider, type and subtype. COALESCE to a string that cannot
-- be a real key, because a null subtype is a genuine case and two rows for
-- "this type, no subtype" would be a bug.
CREATE UNIQUE INDEX plan_agreement_mappings_one_per_pair
  ON plan_agreement_mappings (
    tenant_id,
    provider,
    COALESCE(type_key, '~none~'),
    COALESCE(subtype_key, '~none~')
  )
  WHERE deleted_at IS NULL;
