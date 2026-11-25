-- How a client is joined to a system that is not Halo, and what Huntress
-- says about it.
--
-- `clients.halo_id` has been the only join since migration 003, and it
-- works because Halo is the system of record: one integer, one unique
-- index, done. Huntress is the first system that is not, and Ninja, Unifi
-- and Meraki are behind it. Four more columns on `clients` would be four
-- more unique indexes and four more places the import code has to know
-- about.
--
-- So: one table, one shape, and it records something a column cannot.
-- Whether a person joined this client to that organisation, or whether a
-- name matched and nobody has looked since, are different facts, and a
-- screen that renders them the same has guessed and called it a decision.
--
-- Halo is deliberately NOT moved in here. `halo_id` is load bearing for
-- the client import and its unique index, and moving it is a change to
-- the import rather than a change to the join. One read path resolves
-- both, in domain/clientIntegrations.js, so nothing above the store has
-- to care which of the two holds the answer.

CREATE TABLE client_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  client_id     uuid NOT NULL REFERENCES clients (id),

  -- The connector's provider key: 'huntress', and later 'ninja', 'unifi',
  -- 'meraki'. Matches connector_credentials.provider so the two line up.
  source        text NOT NULL,

  -- Text, not integer. Huntress organisations are integers, Unifi sites
  -- are strings, and a column that has to be cast at every join is worse
  -- than one that is text everywhere.
  external_id   text NOT NULL,

  -- What it was called over there when the link was made. Kept so a
  -- renamed organisation shows as renamed rather than silently becoming
  -- a different thing, and so the screen can name it without a live call.
  external_name text,

  -- 'name'   a name matched and nobody has confirmed it
  -- 'person' somebody chose this, and confirmed_by says who
  matched_by    text NOT NULL,
  confirmed_by  uuid REFERENCES users (id),
  confirmed_at  timestamptz,

  -- When the source last still had this id. A link to an organisation
  -- that has been deleted in Huntress is a thing to notice, not a thing
  -- to quietly drop.
  last_seen_at  timestamptz,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  CONSTRAINT client_links_matched_by_check
    CHECK (matched_by IN ('name', 'person')),
  -- A person match is a decision, and a decision has a time on it.
  CONSTRAINT client_links_confirmed_check
    CHECK (matched_by <> 'person' OR confirmed_at IS NOT NULL)
);

-- One organisation per client per system, in both directions. Two clients
-- both claiming the same Huntress organisation would put one client's
-- security posture on another client's page, which is the worst single
-- thing this product could do.
CREATE UNIQUE INDEX client_links_one_per_client
  ON client_links (tenant_id, client_id, source)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX client_links_one_per_external
  ON client_links (tenant_id, source, external_id)
  WHERE deleted_at IS NULL;

CREATE INDEX client_links_source_idx
  ON client_links (tenant_id, source)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE client_links IS
  'How a client is joined to a system other than Halo. Halo stays on clients.halo_id; domain/clientIntegrations.js resolves both.';


-- --- which plan feature a vendor signal answers --------------------------
--
-- The client Security section lists plan features: Endpoint Protection,
-- Security Awareness Training, Identity Threat Detection & Response and
-- the rest. Huntress reports products: edr, sat, itdr, ispm, siem.
--
-- Joining those two by name in code is the mistake 032 was written to
-- avoid one level up. "Endpoint Protection" is Lindentech's word for it;
-- somebody else calls theirs "Managed Antivirus" and the code would
-- quietly answer nothing.
--
-- Same shape as asset_field_sources: a stored mapping, one row per
-- feature per source, set on a screen. No row means nobody has said what
-- answers this feature, and the screen says exactly that.

CREATE TABLE feature_sources (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  feature_id   uuid NOT NULL REFERENCES plan_features (id),

  source       text NOT NULL,
  -- The vendor's own key for the thing: 'edr', 'sat', 'itdr', 'ispm',
  -- 'siem'. Stored as the vendor spells it, so when it is wrong somebody
  -- knows what to go and look at.
  source_key   text NOT NULL,

  created_by   uuid REFERENCES users (id),
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);

-- One source per feature. A feature answered by two Huntress products
-- would need a rule for disagreement, and there is no honest one.
CREATE UNIQUE INDEX feature_sources_one_per_feature
  ON feature_sources (tenant_id, feature_id, source)
  WHERE deleted_at IS NULL;

-- And one feature per product: two features both claiming 'edr' would put
-- the same number in two rows and make the screen look like two findings.
CREATE UNIQUE INDEX feature_sources_one_per_key
  ON feature_sources (tenant_id, source, source_key)
  WHERE deleted_at IS NULL;


-- --- what Huntress says about a client -----------------------------------
--
-- Header columns for what the screen filters and sorts on, a jsonb body
-- for the breakdown, in the house pattern.
--
-- Every count is NULLABLE and none has a default. This is the whole point
-- of the table. NULL means nobody has read it; 0 means Huntress said
-- zero, which for an organisation entitled to EDR is a finding rather
-- than a blank. A DEFAULT 0 here would turn "not synced" into "no agents"
-- across every client at once.

CREATE TABLE huntress_coverage (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  client_id     uuid NOT NULL REFERENCES clients (id),

  -- Denormalised from client_links so a coverage row can name where it
  -- came from without a join, and so an old row still says which
  -- organisation it was about after the link is changed.
  org_id        text NOT NULL,
  org_name      text,

  -- From GET /v1/organizations, which carries these for every
  -- organisation at once. One or two requests for the whole account.
  agents_count            integer,
  sat_learner_count       integer,
  billable_identity_count integer,
  log_sources_count       integer,
  summary_fetched_at      timestamptz,

  -- From GET /v1/organizations/{id}, one request per organisation, which
  -- is the only call that reports WHICH products are active and how many
  -- agents have stopped calling home.
  --
  -- products NULL means the detail call has not run. An empty array means
  -- it ran and Huntress reported no active products. Those are different
  -- and the screen draws them differently.
  products                  text[],
  unresponsive_agents_count integer,
  outdated_agents_count     integer,
  isolated_agents_count     integer,
  usage                     jsonb,
  usage_fetched_at          timestamptz,

  -- Set when a fetch failed, cleared when one succeeds. A row that is
  -- four days old because Huntress has been returning 503 should say so,
  -- not just look old.
  last_error    text,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX huntress_coverage_one_per_client
  ON huntress_coverage (tenant_id, client_id)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN huntress_coverage.products IS
  'Which keys Huntress returned in actual_usages, which is its statement of the organisation active products. NULL means the per organisation call has not run; an empty array means it ran and reported none.';
