-- The fields VersionFour captures about an asset, decided by whoever owns
-- the type list rather than by this file.
--
-- Designed in docs/ASSETS.md on 24/11/2026. The test for it is not what it
-- can express, it is whether somebody adds a type and three fields without
-- being walked through it. Every documentation tool that has died did so
-- with sixty empty fields per asset.
--
-- Six field types and no more, until something real cannot be said in
-- them. No formulas, no conditionals, no nested groups: each of those is a
-- small feature that makes the editor twice as hard to look at, and this
-- editor wants to be boring.

CREATE TABLE asset_type_fields (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  asset_type_id uuid NOT NULL REFERENCES asset_types (id),

  -- Generated from the label once and then fixed, because it is what the
  -- value is stored under. Renaming the label must never orphan the data.
  key           text NOT NULL,
  label         text NOT NULL,
  field_type    text NOT NULL DEFAULT 'text',

  -- The choices, for a pick list. Empty for every other type.
  options       jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- Free text. A Server with twenty fields in one column is unreadable, so
  -- the form draws an accordion per section, in order.
  section       text,
  help          text,
  required      boolean NOT NULL DEFAULT false,
  position      integer NOT NULL DEFAULT 0,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  CONSTRAINT asset_type_fields_type_check CHECK (
    field_type IN ('text', 'longtext', 'number', 'date', 'boolean', 'select')
  )
);

-- One key per type. Qualified on deleted_at, so a field somebody removed
-- does not block the same name being used again.
CREATE UNIQUE INDEX asset_type_fields_key
  ON asset_type_fields (asset_type_id, key)
  WHERE deleted_at IS NULL;

CREATE INDEX asset_type_fields_type_idx
  ON asset_type_fields (tenant_id, asset_type_id)
  WHERE deleted_at IS NULL;

-- The values, in a column of their own rather than inside `body`.
--
-- This is not tidiness. The import writes `body` wholesale on every
-- update, so a hand typed value living in there would be destroyed by the
-- next sync, silently, and "hand written beats imported" would be a
-- comment rather than a rule. A separate column the import never names
-- makes it structural.
ALTER TABLE assets
  ADD COLUMN fields jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN assets.fields IS
  'Values for asset_type_fields, keyed by field key. Hand written only: no import writes here. When a vendor mapping lands, imported values need somewhere separate so a disagreement is visible rather than resolved by whoever wrote last.';
