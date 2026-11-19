-- Phase 2. The client list.
--
-- clients is the spine. Nearly every table added after this one carries a
-- client_id as well as a tenant_id, and client entitlement is checked
-- against this table on every read.

-- The crown jewels. One Halo key reads every client, one Ninja key reads
-- every organisation. Values in config are encrypted through secretbox
-- before they get here; this table never sees a plaintext secret.
CREATE TABLE connector_credentials (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  kind        text NOT NULL,
  provider    text NOT NULL,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled     boolean NOT NULL DEFAULT true,
  -- Best effort, so the last attempt is recorded whether or not it worked.
  last_tested_at timestamptz,
  last_test_ok   boolean,
  last_test_detail text,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX connector_credentials_key
  ON connector_credentials (tenant_id, kind, provider)
  WHERE deleted_at IS NULL;

-- Small keyed settings, so a filter can grow a field without a migration.
CREATE TABLE settings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  key         text NOT NULL,
  value       jsonb NOT NULL DEFAULT '{}'::jsonb,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX settings_key ON settings (tenant_id, key);

-- Header columns for what is filtered and sorted on, a JSONB body for the
-- rest. A documentation platform grows fields forever and this is how it
-- grows them without a migration each time.
CREATE TABLE clients (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),

  -- The spine. Stored, never re-derived from the name.
  halo_id        integer,
  name           text NOT NULL,
  top_level_id   integer,
  top_level_name text,

  -- VersionFour's own lifecycle, which is not Halo's.
  --   active   : in Halo and in use
  --   inactive : Halo says inactive. A sync may set this
  --   archived : a person decided. A sync must NEVER set this
  status         text NOT NULL DEFAULT 'active',
  archived_at    timestamptz,
  archived_by    uuid REFERENCES users (id),

  -- What Halo itself last said, kept separately from our status so the two
  -- can disagree visibly rather than one quietly overwriting the other.
  halo_inactive  boolean,
  stopped        integer,
  is_vip         boolean NOT NULL DEFAULT false,
  is_account     boolean NOT NULL DEFAULT false,

  -- Halo is already an identity hub. These are joins, so they are columns.
  itglue_id      text,
  xero_id        text,
  xero_tenant_id text,
  accounts_id    text,

  body           jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Not synced is not up to date. Every screen that shows a client shows
  -- this, and a client that has never synced must not look like a fresh one.
  source         text NOT NULL DEFAULT 'halo',
  last_synced_at timestamptz,

  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,

  CONSTRAINT clients_status_check CHECK (status IN ('active', 'inactive', 'archived'))
);

CREATE UNIQUE INDEX clients_halo_id_key
  ON clients (tenant_id, halo_id)
  WHERE deleted_at IS NULL AND halo_id IS NOT NULL;

CREATE INDEX clients_name_idx ON clients (tenant_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX clients_status_idx ON clients (tenant_id, status) WHERE deleted_at IS NULL;
CREATE INDEX clients_top_level_idx ON clients (tenant_id, top_level_id) WHERE deleted_at IS NULL;
CREATE INDEX clients_itglue_idx ON clients (tenant_id, itglue_id) WHERE deleted_at IS NULL AND itglue_id IS NOT NULL;
