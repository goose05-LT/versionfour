-- What a vendor said, the last time we asked.
--
-- Glyn, 08/12/2026: "every time I check on integration hit is reading from
-- registrar and takes a long time. Should it not cache and be on a sync
-- schedule every week for example?"
--
-- He is right, and the current behaviour is worse than slow. The registrar
-- screen is a live SOAP read of 347 domains on every visit, about ten
-- seconds, paid again on every reload and by every person who opens it.
-- A screen nobody wants to open is a screen nobody checks.
--
-- One row per tenant per connector, replaced on each read. Deliberately
-- not a history: this answers "what does Synergy hold", not "what did
-- Synergy hold in March". A real history of a domain's expiry belongs on
-- the domain's own record, where it is already written as imported fields
-- with a fetched-at, and where a person can see it against the client.
--
-- The payload is the vendor's own answer, shaped by the connector and
-- nothing else. The join against what we document is NOT in here and must
-- not be: the documented side changes every time somebody writes a domain
-- down, so a cached join would be wrong within the hour while looking
-- exactly as authoritative as a fresh one.
--
-- ok and error are columns rather than something to infer from the
-- payload. Absent is not empty: "we could not reach Synergy" and "Synergy
-- hold no domains" are opposite facts, and a snapshot that cannot tell
-- them apart would turn an outage into an empty list.

CREATE TABLE IF NOT EXISTS connector_snapshots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  provider    text NOT NULL,
  -- When the vendor was asked. Not when the row was written, though they
  -- are the same here, because the screen says "as at" and that sentence
  -- has to mean the vendor call.
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  ok          boolean NOT NULL DEFAULT false,
  error       jsonb,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- One current answer per connector. The upsert in the store depends on
-- this index existing.
CREATE UNIQUE INDEX IF NOT EXISTS connector_snapshots_one_per_provider
  ON connector_snapshots (tenant_id, kind, provider);
