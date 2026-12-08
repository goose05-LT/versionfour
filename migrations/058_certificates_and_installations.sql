-- SSL certificates, and where each one is actually installed.
--
-- Glyn, 08/12/2026: "In adding these as items to update under clients. I
-- want the usual information on these added. Links to documentation and
-- processes etc. I would also like to link SSL certificates to things like
-- servers and applications and add notes as to where they are installed."
--
-- Three parts, and only the third is new structure.
--
-- 1. A certificate is an asset type, not a table of its own. Asked and
--    answered the same day: "Asset type". Domain was already one (service,
--    410) and a certificate belongs beside it. Everything the ask listed
--    then arrives for free, because assets already have it: a client, a
--    site, provenance for which system told us, documentation and process
--    links, the client screen, search, and audit on reads.
--
-- 2. subject_links learns about assets. It has carried links for standards,
--    systems, documents, processes and clients since migration 025, and an
--    asset was the one obvious subject missing. This is the thing Glyn
--    parked on 03/12/2026 with "lets circle back on the linking until we
--    have built a few more things". More things now exist.
--
-- 3. certificate_installations is new, and is new because the alternative
--    was wrong. A wildcard certificate lives on a load balancer and two web
--    servers and a firewall, and each of those needs its own note saying
--    where in the thing it is and what breaks if it lapses. A generic link
--    carries a label and nothing else, so it cannot hold that. One row per
--    place it is installed, each with its own note.

-- --- 1. the asset type ------------------------------------------------------

-- Every tenant that exists today. New tenants get it from SEED_TYPES in
-- domain/assetTypes.js, which this mirrors. ON CONFLICT DO NOTHING because
-- the seed is idempotent and a tenant who already has the key keeps their
-- own name for it: the list is theirs from the moment it exists.
INSERT INTO asset_types (tenant_id, key, name, kind, sort)
SELECT id, 'ssl_certificate', 'SSL Certificate', 'service', 415
  FROM tenants
ON CONFLICT DO NOTHING;

-- --- 2. links on an asset ---------------------------------------------------

-- Replaced rather than widened in place, because that is the only way
-- Postgres offers. Nothing else about the constraint changes.
ALTER TABLE subject_links
  DROP CONSTRAINT subject_links_subject_check;

ALTER TABLE subject_links
  ADD CONSTRAINT subject_links_subject_check
  CHECK (subject_type IN (
    'standard', 'plan_feature', 'system', 'document', 'process_template',
    'process_template_step', 'onboarding_template_step', 'client', 'asset'
  ));

-- --- 3. where a certificate is installed ------------------------------------

CREATE TABLE certificate_installations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  -- Carried rather than read through the certificate, because this is what
  -- entitlement is checked against and that check should never depend on a
  -- join being written correctly somewhere else.
  client_id     uuid NOT NULL REFERENCES clients (id),

  certificate_id uuid NOT NULL REFERENCES assets (id),

  -- Where it is installed. Exactly one of these three answers, and the
  -- third exists because documentation has to be able to record a true
  -- thing about a server nobody has documented yet. "On the old Exchange
  -- box in the comms room" is worth more than an empty tab.
  installed_on_asset_id  uuid REFERENCES assets (id),
  installed_on_system_id uuid REFERENCES systems (id),
  location      text,

  -- What a person needs to know at 2am: which binding, which path, what
  -- stops working, who to ring.
  note          text,

  -- When somebody last checked this is still true, and who. An
  -- installation record nobody has confirmed for two years is not the same
  -- as one confirmed last week, and the screen says which.
  confirmed_at  timestamptz,
  confirmed_by  uuid REFERENCES users (id),

  position      integer NOT NULL DEFAULT 0,

  created_by    uuid REFERENCES users (id),
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  -- A row that does not say where is not a record of where it is installed.
  CONSTRAINT certificate_installations_where_check CHECK (
    installed_on_asset_id IS NOT NULL
    OR installed_on_system_id IS NOT NULL
    OR (location IS NOT NULL AND btrim(location) <> '')
  ),

  -- And it says it once. Pointing at an asset and a system at the same time
  -- is two facts in one row, and nobody can later tell which was meant.
  CONSTRAINT certificate_installations_one_target_check CHECK (
    (CASE WHEN installed_on_asset_id IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN installed_on_system_id IS NOT NULL THEN 1 ELSE 0 END)
    <= 1
  )
);

CREATE INDEX certificate_installations_cert_idx
  ON certificate_installations (tenant_id, certificate_id, position)
  WHERE deleted_at IS NULL;

-- The other direction, which is the question asked in an outage: what is
-- going to break when this server's certificate lapses.
CREATE INDEX certificate_installations_asset_idx
  ON certificate_installations (tenant_id, installed_on_asset_id)
  WHERE deleted_at IS NULL AND installed_on_asset_id IS NOT NULL;

CREATE INDEX certificate_installations_client_idx
  ON certificate_installations (tenant_id, client_id)
  WHERE deleted_at IS NULL;

-- One row per certificate and target. Two rows saying the same certificate
-- is on the same server, with different notes, is how a person ends up
-- reading the stale one. COALESCE to a uuid that cannot be a real key,
-- because a typed location is a legitimate target and NULLs would never
-- collide with each other.
CREATE UNIQUE INDEX certificate_installations_one_per_target
  ON certificate_installations (
    tenant_id,
    certificate_id,
    COALESCE(installed_on_asset_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(installed_on_system_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(lower(btrim(location)), '')
  )
  WHERE deleted_at IS NULL;
