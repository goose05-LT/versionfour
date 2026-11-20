-- Phase 3, second pass. Excluding a vendor type.
--
-- "Not decided yet" and "decided: we do not want this" are opposite facts
-- and were rendering the same. Workstation Setup, New User Setup and
-- Disable User Process are processes Lindentech put in Halo as assets and
-- will delete there; VersionFour grows its own process section instead. A
-- worklist that keeps asking about them forever is a worklist nobody reads.

ALTER TABLE asset_type_mappings ADD COLUMN excluded_at timestamptz;
ALTER TABLE asset_type_mappings ADD COLUMN excluded_by uuid REFERENCES users (id);
ALTER TABLE asset_type_mappings ADD COLUMN excluded_reason text;

-- An excluded type is settled, so it leaves the unmapped worklist.
DROP INDEX asset_type_mappings_unmapped_idx;
CREATE INDEX asset_type_mappings_unmapped_idx
  ON asset_type_mappings (tenant_id, asset_count DESC)
  WHERE deleted_at IS NULL AND asset_type_id IS NULL AND excluded_at IS NULL;

-- A type cannot be both mapped and excluded: that is two different answers
-- to the same question.
ALTER TABLE asset_type_mappings ADD CONSTRAINT asset_type_mappings_decided_once
  CHECK (NOT (asset_type_id IS NOT NULL AND excluded_at IS NOT NULL));

-- Assets whose type was excluded are not deleted. They keep their Halo type
-- and stop appearing as something to deal with, because deleting
-- documentation on the strength of a filing decision is how a documentation
-- platform loses things.
ALTER TABLE assets ADD COLUMN type_excluded boolean NOT NULL DEFAULT false;

CREATE INDEX assets_excluded_idx
  ON assets (tenant_id, type_excluded)
  WHERE deleted_at IS NULL AND type_excluded = true;
