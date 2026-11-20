-- Phase 3. Assets, and the asset type map.
--
-- Halo has 11,717 assets across 59 asset types, in three naming conventions
-- at once, with NMS_ROUTER and Router both present and fifteen entries that
-- are not devices at all. See docs/ASSETS.md.
--
-- So VersionFour owns its own type list and every connector maps into it.
-- The mapping is a table a person looks at and changes, not a lookup buried
-- in code, because the list is a business decision and it will change.

-- Lindentech's own asset types.
CREATE TABLE asset_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  -- Stable across renames. The display name can change; this cannot.
  key         text NOT NULL,
  name        text NOT NULL,

  --   device  : a thing with a serial number
  --   record  : documentation Halo happens to store as an asset
  --   service : a thing bought rather than racked
  --
  -- Phase 6 overlays Ninja and Unifi telemetry onto device rows and must
  -- never try it on a backup runbook. This column is what stops it.
  kind        text NOT NULL DEFAULT 'device',

  sort        integer NOT NULL DEFAULT 100,
  body        jsonb NOT NULL DEFAULT '{}'::jsonb,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT asset_types_kind_check CHECK (kind IN ('device', 'record', 'service'))
);

CREATE UNIQUE INDEX asset_types_key
  ON asset_types (tenant_id, key)
  WHERE deleted_at IS NULL;

-- One row per vendor type. Ninja and Unifi map into the same list later
-- without anything touching the assets themselves.
CREATE TABLE asset_type_mappings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),

  source        text NOT NULL,
  source_id     text NOT NULL,
  -- Carried so an unmapped row can still be read by a person, and so a
  -- rename in Halo is visible rather than silent.
  source_name   text NOT NULL,

  -- NULL means seen but not yet mapped. That is a worklist row, not a gap,
  -- and it is why this column is nullable rather than the row being absent.
  asset_type_id uuid REFERENCES asset_types (id),

  -- No silent auto-mapping. A suggestion is recorded with its reasoning and
  -- stays a suggestion until somebody confirms it.
  suggested_type_id uuid REFERENCES asset_types (id),
  suggestion_reason text,

  confirmed_at  timestamptz,
  confirmed_by  uuid REFERENCES users (id),

  -- How many assets carry this vendor type, from the last import. An
  -- unmapped type with 400 assets behind it is the most interesting row on
  -- the screen, and this is what sorts it there.
  asset_count   integer NOT NULL DEFAULT 0,
  last_seen_at  timestamptz,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX asset_type_mappings_source_key
  ON asset_type_mappings (tenant_id, source, source_id)
  WHERE deleted_at IS NULL;

CREATE INDEX asset_type_mappings_unmapped_idx
  ON asset_type_mappings (tenant_id, asset_count DESC)
  WHERE deleted_at IS NULL AND asset_type_id IS NULL;

CREATE TABLE assets (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  client_id      uuid NOT NULL REFERENCES clients (id),
  -- An asset may sit at a client with no site named.
  site_id        uuid REFERENCES sites (id),

  halo_id        integer,
  halo_client_id integer,
  halo_site_id   integer,

  name           text NOT NULL,
  inventory_number text,

  -- Both types are kept. The vendor's one is what Halo says, ours is what
  -- the map made of it, and keeping both means a wrong mapping is visible
  -- and reversible rather than baked in at import time.
  source         text NOT NULL DEFAULT 'halo',
  source_type_id text,
  source_type_name text,
  asset_type_id  uuid REFERENCES asset_types (id),

  status         text NOT NULL DEFAULT 'active',
  archived_at    timestamptz,
  archived_by    uuid REFERENCES users (id),
  halo_inactive  boolean,
  criticality    integer,

  business_owner text,
  technical_owner text,
  username       text,

  -- Join keys to the systems that will overlay this asset later. Already
  -- populated in Halo on a good many of them, which is most of phase 4 done
  -- before it starts.
  ninja_id       text,
  automate_id    text,
  auvik_id       text,
  datto_id       text,
  itglue_url     text,

  body           jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at timestamptz,

  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,

  CONSTRAINT assets_status_check CHECK (status IN ('active', 'inactive', 'archived'))
);

CREATE UNIQUE INDEX assets_halo_id_key
  ON assets (tenant_id, halo_id)
  WHERE deleted_at IS NULL AND halo_id IS NOT NULL;

CREATE INDEX assets_client_idx ON assets (tenant_id, client_id) WHERE deleted_at IS NULL;
CREATE INDEX assets_site_idx ON assets (tenant_id, site_id) WHERE deleted_at IS NULL AND site_id IS NOT NULL;
CREATE INDEX assets_type_idx ON assets (tenant_id, asset_type_id) WHERE deleted_at IS NULL;
CREATE INDEX assets_name_idx ON assets (tenant_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX assets_ninja_idx ON assets (tenant_id, ninja_id) WHERE deleted_at IS NULL AND ninja_id IS NOT NULL;

-- An asset whose vendor type nobody has mapped yet. Not an error state: it
-- imports, it is visible, and somebody deals with it.
CREATE INDEX assets_unmapped_idx
  ON assets (tenant_id, source_type_name)
  WHERE deleted_at IS NULL AND asset_type_id IS NULL;
