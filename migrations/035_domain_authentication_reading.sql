-- What EasyDMARC says about a client's sending domains.
--
-- Probed 25/11/2026, see docs/EASYDMARC.md. One call per client:
-- POST /v1/domains/overview with the organizationId, which returns one
-- row per domain carrying the policy, whether the domain sends, and how
-- much real mail is passing SPF and DKIM.
--
-- No client_links table here and no second join: an EasyDMARC
-- organisation is a client, exactly as a Huntress organisation is, and
-- client_links already holds that with source = 'easydmarc'. That is
-- the whole reason it was built as a table rather than a column.
--
-- Unlike Huntress there is no cheap all-organisations summary call, so
-- there is one reading rather than two tiers. What there is instead is
-- a window: the compliance figures cover startDate to endDate, and a
-- percentage stored without the dates it was measured over is a number
-- nobody can check. Hence window_start and window_end, not null when
-- there is a reading.

CREATE TABLE domain_authentication (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  client_id     uuid NOT NULL REFERENCES clients (id),

  -- Denormalised from client_links, so an old reading still names the
  -- organisation it was about after the link is changed.
  org_id        text NOT NULL,
  org_name      text,

  -- Header columns for what the screen counts, a jsonb body for the
  -- per domain detail. Every count is NULLABLE with no default: a
  -- DEFAULT 0 would turn "not read" into "no domains" across every
  -- client at once, which is the mistake this product keeps refusing
  -- to make.
  --
  -- Sending and parked are counted apart on purpose. A parked domain
  -- at p=reject is correct and expected; a sending domain at p=none is
  -- monitoring, not enforcement. One number over both would let a
  -- client look protected for owning dormant domains.
  domains_total   integer,
  sending_total   integer,
  parked_total    integer,

  -- Of the SENDING domains only.
  --
  -- missing and none are kept apart as well. missing is no DMARC record
  -- at all; none is a record that exists and is set to monitor. Nobody
  -- having started and somebody having started and stopped are
  -- different problems for different people.
  reject_count     integer,
  quarantine_count integer,
  none_count       integer,
  missing_count    integer,
  invalid_count    integer,

  -- EasyDMARC's own figure, over the window below.
  overall_compliance numeric(5,2),
  window_start       date,
  window_end         date,

  domains       jsonb,
  fetched_at    timestamptz,
  last_error    text,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX domain_authentication_one_per_client
  ON domain_authentication (tenant_id, client_id)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN domain_authentication.sending_total IS
  'Domains EasyDMARC reports as type=sending. The enforcement counts below are of these only: a parked domain at reject is expected and says nothing about whether the client is protected when they send.';

COMMENT ON COLUMN domain_authentication.overall_compliance IS
  'EasyDMARC''s own compliance figure over window_start to window_end. Meaningless without those dates, which is why they are stored beside it.';
