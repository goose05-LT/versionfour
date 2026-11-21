-- Phase 5. The values a plan cell can hold, and the Halo agreement join.
--
-- Two more values, both taken from Lindentech's own Cyber-First Plan Guide
-- rather than invented. Its legend reads:
--
--   tick  included
--   PAYG  available pay-as-you-go at our standard rates
--   No    not included
--
-- and the grid also uses "Quoted" for service requests on Complete and for
-- larger changes on Core. Without both of those, importing Lindentech's own
-- guide would quietly lose information, which is the thing this product is
-- supposed to stop.
--
-- Vocabulary note, because migration 012 cannot be edited once applied:
-- a plan's `retired_at` is what the screens call **archived**. An archived
-- plan keeps its own inclusions and its own cells, so a legacy matrix stays
-- readable forever; it just stops appearing beside the current plans.

ALTER TABLE plan_feature_values
  DROP CONSTRAINT plan_feature_values_included_check;

ALTER TABLE plan_feature_values
  ADD CONSTRAINT plan_feature_values_included_check
  CHECK (included IN ('yes', 'no', 'optional', 'addon', 'payg', 'quoted'));

-- --- Halo agreements --------------------------------------------------------
--
-- What `/ClientContract` actually gives us, measured against the live tenant
-- on 21/11/2026 across 494 contracts:
--
--   contracttype_name   2 values: Fixed (490) and Pre-Pay (4). This is the
--                       billing type, not the service plan
--   subtype             a bare integer: 1 (336), none (46), 0 (39), 9 (28),
--                       5 (16), 10 (9), 11 (7), 2 (6), 6 (4), 4 (2), 12 (1)
--   client_id           on every one of the 494
--
-- `/ClientContract/{id}` returns 401 for the API application we hold, and no
-- reachable lookup resolves a subtype id to a name. So Halo will tell us the
-- id and never the word.
--
-- That is why `label` is here. A person names each subtype from what they
-- know of their own Halo and maps it to a plan, the same rule as the asset
-- type map: the system shows what it found and a person decides. Nothing is
-- auto-guessed from a number.

CREATE TABLE plan_agreement_mappings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  plan_id     uuid NOT NULL REFERENCES plans (id),

  -- As Halo reports them.
  agreement_type text NOT NULL,
  -- Null means Halo sent no subtype at all, which 46 contracts do, and that
  -- is a mapping in its own right rather than a gap to ignore.
  agreement_subtype integer,

  -- What that id means, in Lindentech's words, because Halo will not say.
  label       text,

  -- Off by default. A mapping somebody is still working out must not start
  -- changing what clients are on.
  auto_apply  boolean NOT NULL DEFAULT false,

  created_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

-- One plan per type and subtype pair. COALESCE because a null subtype is a
-- real case and two rows for "Fixed with no subtype" would be a bug.
CREATE UNIQUE INDEX plan_agreement_mappings_one_per_pair
  ON plan_agreement_mappings (tenant_id, lower(agreement_type), COALESCE(agreement_subtype, -1))
  WHERE deleted_at IS NULL;

CREATE INDEX plan_agreement_mappings_plan_idx
  ON plan_agreement_mappings (plan_id)
  WHERE deleted_at IS NULL;

-- Where a client's plan came from, so an automatic one can be told from a
-- decision somebody made. Hand-written beats imported, and an auto-apply must
-- never silently replace a plan a person put there.
ALTER TABLE client_plans
  ADD COLUMN source text NOT NULL DEFAULT 'manual';

ALTER TABLE client_plans
  ADD CONSTRAINT client_plans_source_check
  CHECK (source IN ('manual', 'bulk', 'agreement'));
