-- Where one of our asset fields gets its value from, and the vendor's own
-- catalogue of fields to choose from.
--
-- Designed in docs/ASSETS.md after reading the live Halo tenant on
-- 24/11/2026. Two facts from that probe shape these tables.
--
-- One: Halo numbers its fields rather than nesting them, so there is no
-- path into the record to store. A mapping is a field id.
--
-- Two: GET /Asset does not return field values at all, only GET /Asset/{id}
-- does, so reading every value is one request per asset. What IS free is
-- key_field, key_field2 and key_field3 on the cheap list call: those are
-- custom field values, and the asset type says which three they are. That
-- is why the catalogue records a slot.

-- The vendor's fields, per vendor asset type. Read from the vendor, never
-- typed, and nothing in here is a decision: it is what exists over there.
CREATE TABLE source_type_fields (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),

  -- 'halo' today. Matches asset_type_mappings.source, and source_type_id
  -- matches asset_type_mappings.source_id, so the two line up.
  source          text NOT NULL,
  source_type_id  text NOT NULL,
  source_field_id text NOT NULL,

  label           text NOT NULL,

  -- Halo's one character code: X text, D date, C currency, H hyperlink,
  -- 10 rich text, V and 6 a lookup, P password. Stored as the vendor sent
  -- it rather than translated, because translating on the way in loses the
  -- one thing a later question needs.
  type_code       text,
  sequence        integer NOT NULL DEFAULT 0,

  -- 1, 2 or 3 when this field is one of the three whose value arrives free
  -- on the list call. Null for every other field.
  key_field_slot  integer,

  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,

  CONSTRAINT source_type_fields_slot_check CHECK (
    key_field_slot IS NULL OR key_field_slot BETWEEN 1 AND 3
  )
);

-- Halo lists the same field twice on a type: Serial Number is at sequence
-- 9 and again at 12 on WINDOWS_SERVER. One row per field per type, so the
-- duplicate collapses here rather than being a choice somebody has to make
-- twice on screen.
CREATE UNIQUE INDEX source_type_fields_one
  ON source_type_fields (tenant_id, source, source_type_id, source_field_id)
  WHERE deleted_at IS NULL;

CREATE INDEX source_type_fields_type_idx
  ON source_type_fields (tenant_id, source, source_type_id)
  WHERE deleted_at IS NULL;

-- The mapping itself. One of our fields, and the vendor field that fills it.
CREATE TABLE asset_field_sources (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  asset_type_field_id uuid NOT NULL REFERENCES asset_type_fields (id),

  source              text NOT NULL,
  source_field_id     text NOT NULL,

  -- What the vendor called it on the day somebody mapped it. Kept so a
  -- rename over there reads as a rename rather than as a field that
  -- vanished, which is the difference between a question and a panic.
  source_label        text NOT NULL,

  created_by          uuid REFERENCES users (id),
  version             integer NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz
);

-- One source per vendor per field. When a second vendor can fill the same
-- field, that is a precedence decision and it gets its own migration and
-- its own screen rather than being half present here.
CREATE UNIQUE INDEX asset_field_sources_one
  ON asset_field_sources (asset_type_field_id, source)
  WHERE deleted_at IS NULL;

CREATE INDEX asset_field_sources_tenant_idx
  ON asset_field_sources (tenant_id, source)
  WHERE deleted_at IS NULL;

-- Imported values, in a column of their own, for the same structural
-- reason assets.fields is in one of its own.
--
-- assets.fields          typed by a person. No import writes it
-- assets.imported_fields written by the import. No person types it
--
-- Neither can destroy the other, because neither is ever written by the
-- other's code path. A disagreement between them is a conflict somebody
-- resolves, not a race settled by whoever ran last.
ALTER TABLE assets
  ADD COLUMN imported_fields jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN assets.imported_fields IS
  'Values pulled from a vendor for mapped asset_type_fields, keyed by our field key: { value, raw, source, sourceFieldId, sourceLabel, problem }. A mapped field the vendor returned nothing for is absent here rather than null, because not fetched and empty are different facts.';
