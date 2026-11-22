-- Stage 3. The client page: documentation and network information.
--
-- This is the ITGlue replacement proper, and the two rules that shape it are
-- the ones in CLAUDE.md rather than anything clever.
--
--   Header columns for what you filter and sort on, a JSONB body for the
--   rich content. A documentation platform grows fields forever, and this is
--   how it grows them without a migration each time.
--
--   Absent is not empty, and not synced is not up to date. Every record says
--   where it came from and, where it came from a system, when it was last
--   fetched. A VLAN somebody typed and a VLAN Unifi reported are different
--   facts with different trust, and rendering them the same is lying by
--   omission.
--
-- Networks are a table of their own rather than a document kind, for one
-- reason worth writing down: stage 5 pulls them live from Unifi and Meraki,
-- and a prose body cannot be compared against what a controller reports.
-- Structure now is what makes "hand-written beats imported, and imported
-- never silently overwrites it" enforceable later instead of aspirational.

-- --- documents --------------------------------------------------------------

CREATE TABLE documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  -- Documentation belongs to exactly one client, and that is what access is
  -- checked against.
  client_id   uuid NOT NULL REFERENCES clients (id),
  -- Filed by technology domain, the same fourteen the standards use, so a
  -- document and the standard it supports are found the same way.
  domain_id   uuid REFERENCES technology_domains (id),
  -- Optional, because plenty of documentation is about one site rather than
  -- the whole client.
  site_id     uuid REFERENCES sites (id),

  title       text NOT NULL,
  -- Deliberately free text rather than a CHECK or a lookup table. The right
  -- list of document kinds is a business decision that changes, and the
  -- screen offers what this tenant already uses rather than guessing.
  kind        text NOT NULL DEFAULT 'note',
  -- One line, shown in lists so a list is readable without opening anything.
  summary     text,
  -- The rich content. Sections, each with a heading and body, so it can grow
  -- without a migration.
  body        jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Where this came from. 'hand' means a person wrote it, which is the
  -- highest trust there is here and the thing an import must never quietly
  -- overwrite.
  source      text NOT NULL DEFAULT 'hand',
  source_system_id uuid REFERENCES systems (id),
  external_ref text,
  -- Null for hand-written. For anything imported this is the whole of "not
  -- synced is not up to date".
  last_fetched_at timestamptz,

  -- Draft is somebody still writing. Superseded is kept on purpose: a
  -- runbook that was replaced still answers what we used to do.
  status      text NOT NULL DEFAULT 'current',
  -- Documentation nobody rereads goes wrong quietly. A date is the cheapest
  -- way to make that visible.
  review_due  date,

  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT documents_status_check
    CHECK (status IN ('draft', 'current', 'superseded'))
);

CREATE INDEX documents_client ON documents (tenant_id, client_id)
  WHERE deleted_at IS NULL;
CREATE INDEX documents_domain ON documents (tenant_id, domain_id)
  WHERE deleted_at IS NULL;
CREATE INDEX documents_site ON documents (tenant_id, site_id)
  WHERE deleted_at IS NULL AND site_id IS NOT NULL;
CREATE INDEX documents_kind ON documents (tenant_id, kind)
  WHERE deleted_at IS NULL;
CREATE INDEX documents_review ON documents (tenant_id, review_due)
  WHERE deleted_at IS NULL AND review_due IS NOT NULL;

-- --- versions ---------------------------------------------------------------
--
-- The question is always what it said last week. A row goes in here holding
-- the content as it was BEFORE each edit, so this table is the history and
-- `documents` is the present. Writing the new content here instead would
-- mean every read of the current version had to find the latest row.

CREATE TABLE document_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,

  -- The version number this row holds, not the one that replaced it.
  version     integer NOT NULL,
  title       text NOT NULL,
  kind        text NOT NULL,
  summary     text,
  body        jsonb NOT NULL DEFAULT '{}'::jsonb,
  domain_id   uuid REFERENCES technology_domains (id),
  site_id     uuid REFERENCES sites (id),
  status      text NOT NULL,

  -- Who replaced it, and why if they said. A version history without an
  -- author answers half the question.
  changed_by  uuid REFERENCES users (id),
  change_note text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX document_versions_one_per_version
  ON document_versions (document_id, version);
CREATE INDEX document_versions_doc
  ON document_versions (tenant_id, document_id, version DESC);

-- --- networks ---------------------------------------------------------------
--
-- VLANs, subnets, wifi, WAN links and site to site tunnels.
--
-- There is deliberately no field for a wifi key or any other secret. Stored
-- client credentials are stage 6, they start with a decision rather than a
-- build, and adding a password column here because it would be convenient is
-- exactly how this product becomes a liability. The security column says
-- WPA2 or WPA3 Enterprise. It does not say what the passphrase is.

CREATE TABLE networks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  site_id     uuid REFERENCES sites (id),

  name        text NOT NULL,
  kind        text NOT NULL DEFAULT 'vlan',

  vlan_id     integer,
  cidr        text,
  gateway     text,
  dhcp_range  text,
  dns         text,
  ssid        text,
  -- WPA2 Personal, WPA3 Enterprise, open. Never the key.
  security    text,
  notes       text,

  source      text NOT NULL DEFAULT 'hand',
  source_system_id uuid REFERENCES systems (id),
  external_ref text,
  last_fetched_at timestamptz,

  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT networks_kind_check
    CHECK (kind IN ('vlan', 'subnet', 'wifi', 'wan', 'vpn', 'other')),
  CONSTRAINT networks_vlan_range
    CHECK (vlan_id IS NULL OR vlan_id BETWEEN 1 AND 4094)
);

CREATE INDEX networks_client ON networks (tenant_id, client_id)
  WHERE deleted_at IS NULL;
CREATE INDEX networks_site ON networks (tenant_id, site_id)
  WHERE deleted_at IS NULL AND site_id IS NOT NULL;
