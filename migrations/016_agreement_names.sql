-- Phase 5. Map on what Halo's own screen shows, not on what the list
-- endpoint happens to call things.
--
-- Migration 015 mapped on `contracttype_name`, which reads Fixed or Pre-Pay.
-- That is wrong. Checked against Halo's own contract screen for BOU0001:
--
--   Contract Type       Managed Services Agreement   <- billingdescription
--   Agreement Subtype   MSP - Legacy Premium         <- subtype
--   Labour Type         Fixed                        <- contracttype_name
--
-- So the field the API calls `contracttype` is the **labour type**, and the
-- two fields a plan should actually be mapped on are `billingdescription`
-- and `subtype`. Both come back as bare integers.
--
-- Both resolve through Halo lookups, found by asking /Lookup for every
-- lookup at once (`/Lookup?contract_id=<any>` returns all 2,450 entries with
-- a `lookupid` on each):
--
--   lookup 28  the contract type: Managed Services Agreement, IT Support
--              Complete, IT Support Core, Hosting Service Agreement, and so on
--   lookup 76  the agreement subtype: MSP - Core, MSP - Complete,
--              MSP - Legacy Premium, MSP - Legacy Standard,
--              MSP - Legacy Essentials, MSP - Legacy Ultimate
--
-- Those two lookup ids are per-instance Halo configuration. The connector
-- reads them live rather than holding a copy, so a subtype added in Halo
-- tomorrow appears here without a deploy. If Halo ever returns nothing for
-- them, the screen shows the bare id and says the name could not be read,
-- which is the honest failure rather than a blank.
--
-- Nothing had been mapped yet, so the old rows go rather than being migrated
-- onto a key that never meant what it said.

DELETE FROM plan_agreement_mappings;

DROP INDEX plan_agreement_mappings_one_per_pair;

ALTER TABLE plan_agreement_mappings
  ADD COLUMN agreement_type_id integer;

-- The names as Halo had them when the mapping was made, so a screen can read
-- even if Halo is down, and so a renamed subtype is visible as a change
-- rather than silently redefining an existing mapping.
ALTER TABLE plan_agreement_mappings
  ADD COLUMN subtype_label text;

COMMENT ON COLUMN plan_agreement_mappings.agreement_type IS
  'Contract type name as Halo had it. agreement_type_id is the key.';
COMMENT ON COLUMN plan_agreement_mappings.label IS
  'What Lindentech calls this pair. Optional, since Halo now gives names.';

-- The key is the pair of ids. A null subtype is a real case, which 46
-- contracts have, and is a mapping in its own right.
CREATE UNIQUE INDEX plan_agreement_mappings_one_per_pair
  ON plan_agreement_mappings (
    tenant_id,
    COALESCE(agreement_type_id, -1),
    COALESCE(agreement_subtype, -1)
  )
  WHERE deleted_at IS NULL;
