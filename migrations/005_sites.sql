-- Phase 2, third pass. Sites.
--
-- A client has many sites: 204 across the 69 managed clients, 46 of them
-- with more than one and one with sixteen. Documentation hangs off a site at
-- least as often as off a client, so sites go in now rather than later.
--
-- Probed 19/11/2026. GET /Site returns 24 fields per record; GET /Site/{id}
-- returns 76. The address and the external ids are only in the second, so
-- the import lists and then fetches detail for the sites it is keeping.

CREATE TABLE sites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  -- Every site belongs to exactly one client, and that is what access is
  -- checked against. A site whose client is not imported is not imported.
  client_id      uuid NOT NULL REFERENCES clients (id),

  halo_id        integer,
  -- Kept alongside client_id so an import can match without a join back
  -- through our own ids.
  halo_client_id integer,
  name           text NOT NULL,

  status         text NOT NULL DEFAULT 'active',
  archived_at    timestamptz,
  archived_by    uuid REFERENCES users (id),
  halo_inactive  boolean,
  stopped        integer,

  phone          text,
  timezone       text,

  -- Joins to other systems, so they are columns. ninja_id is populated on
  -- 23 of 25 managed sites sampled, which is most of phase 3 done already.
  itglue_id      text,
  ninja_id       text,
  azure_tenant_id text,

  -- Rich content, which grows forever, so it does not get a column each.
  address        jsonb NOT NULL DEFAULT '{}'::jsonb,
  body           jsonb NOT NULL DEFAULT '{}'::jsonb,

  source         text NOT NULL DEFAULT 'halo',
  last_synced_at timestamptz,
  -- Absent is not empty: a site listed but never detail-fetched has no
  -- address because nobody asked, not because it has none.
  detail_fetched_at timestamptz,

  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,

  CONSTRAINT sites_status_check CHECK (status IN ('active', 'inactive', 'archived'))
);

CREATE UNIQUE INDEX sites_halo_id_key
  ON sites (tenant_id, halo_id)
  WHERE deleted_at IS NULL AND halo_id IS NOT NULL;

CREATE INDEX sites_client_idx ON sites (tenant_id, client_id) WHERE deleted_at IS NULL;
CREATE INDEX sites_name_idx ON sites (tenant_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX sites_ninja_idx ON sites (tenant_id, ninja_id) WHERE deleted_at IS NULL AND ninja_id IS NOT NULL;
