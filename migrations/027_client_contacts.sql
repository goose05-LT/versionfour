-- A client's own people.
--
-- Not users. `users` is who can sign in to VersionFour, and that word meant
-- both things for about a week, which is why the Lindentech side is called
-- People under Admin now. **A contact cannot sign in.** No password, no
-- session, no role. If a client ever gets a portal that is a separate
-- decision with its own threat model, and it does not begin by quietly
-- adding a password_hash to this table.
--
-- Halo holds 29,878 of these across 1,550 clients. VersionFour manages 65,
-- so the import fetches per client rather than sweeping the lot: 65 calls
-- instead of 299 pages, and nothing arrives that was never wanted.

CREATE TABLE client_contacts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  -- Every contact belongs to exactly one client, and that is what access is
  -- checked against. A contact whose client is not imported is not imported.
  client_id     uuid NOT NULL REFERENCES clients (id),
  site_id       uuid REFERENCES sites (id),

  halo_id       integer,
  name          text NOT NULL,
  first_name    text,
  last_name     text,
  job_title     text,
  email         text,
  phone         text,
  mobile        text,

  -- Halo's own flags, kept rather than collapsed, because each is a
  -- decision somebody made in Halo and losing it means somebody makes it
  -- again here.
  is_key_contact     boolean NOT NULL DEFAULT false,
  is_service_account boolean NOT NULL DEFAULT false,
  -- Halo says they have left. Kept and shown rather than deleted: who used
  -- to be the contact is a real question.
  halo_inactive      boolean,

  -- The Entra object id, which Halo already holds on 1,992 of the 5,000
  -- sampled. This is the join to every other system that knows about
  -- people, populated by somebody else, for free.
  entra_oid     text,

  -- Hand written beats imported, so which one this is has to be a fact.
  source          text NOT NULL DEFAULT 'hand',
  last_fetched_at timestamptz,

  -- Ours, not Halo's. An import never touches these.
  notes         text,
  body          jsonb NOT NULL DEFAULT '{}'::jsonb,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  CONSTRAINT client_contacts_source_check
    CHECK (source IN ('hand', 'halo'))
);

-- One Halo contact is one row. Two would mean the match was wrong, and the
-- database is the only place that cannot be argued with.
CREATE UNIQUE INDEX client_contacts_halo_key
  ON client_contacts (tenant_id, halo_id)
  WHERE deleted_at IS NULL AND halo_id IS NOT NULL;

CREATE INDEX client_contacts_client_idx
  ON client_contacts (tenant_id, client_id)
  WHERE deleted_at IS NULL;

CREATE INDEX client_contacts_site_idx
  ON client_contacts (site_id)
  WHERE deleted_at IS NULL AND site_id IS NOT NULL;

-- The overlay join. Not unique: two people genuinely can share nothing
-- else, but a duplicated oid means two rows are the same person and that is
-- worth being able to find.
CREATE INDEX client_contacts_entra_idx
  ON client_contacts (tenant_id, entra_oid)
  WHERE deleted_at IS NULL AND entra_oid IS NOT NULL;

CREATE INDEX client_contacts_email_idx
  ON client_contacts (tenant_id, lower(email))
  WHERE deleted_at IS NULL AND email IS NOT NULL;

-- No table for the other sources yet, on purpose. The overlay in
-- docs/CLIENT_USERS.md is one row per source per contact, and the second
-- source is Microsoft 365 in module 8. Designing that table now would mean
-- guessing the shape of what Graph returns, and a guessed schema is harder
-- to correct than an absent one. The join it will match on is already here.
