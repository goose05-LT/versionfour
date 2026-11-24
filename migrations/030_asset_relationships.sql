-- One asset's relationship to another.
--
-- Asked for on 24/11/2026: an iLO manages a server, a Logitech panel is
-- part of a meeting room system, a UPS powers a rack. Until now an asset
-- could point at a document or a process through subject_links, and at
-- nothing of its own kind.
--
-- **One row, read from both ends.** "A manages B" is the same fact as "B
-- is managed by A", so it is stored once and the other end is rendered
-- with the inverse word. Storing both directions is how two rows that
-- are meant to agree stop agreeing, and then nobody knows which is true.
--
-- This is also what a rack diagram is made of. Worth building once as a
-- real relationship rather than twice as a drawing and a list.

CREATE TABLE asset_relationships (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),

  -- Both ends belong to this client, enforced below. Entitlement is
  -- checked against the client, the same as everything else, and a
  -- relationship is not a way to see an asset you could not otherwise.
  client_id     uuid NOT NULL REFERENCES clients (id),

  from_asset_id uuid NOT NULL REFERENCES assets (id),
  to_asset_id   uuid NOT NULL REFERENCES assets (id),
  relation      text NOT NULL,

  -- Why, in a person's words. "Out of band only, not on the data VLAN"
  -- is the sort of thing that is worth more than the link itself.
  note          text,

  -- Hand made today. A connector that discovers topology will set this
  -- to its own name, and then the two have to be told apart: a link
  -- somebody drew and a link a machine inferred are different claims.
  source        text NOT NULL DEFAULT 'manual',

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES users (id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  -- An asset cannot be related to itself. Cheap to prevent, confusing to
  -- find later.
  CONSTRAINT asset_relationships_not_self CHECK (from_asset_id <> to_asset_id)
);

-- One relation per ordered pair. The same two assets may hold more than
-- one relationship, because "powers" and "connected to" can both be true
-- of a UPS and a switch.
CREATE UNIQUE INDEX asset_relationships_pair
  ON asset_relationships (from_asset_id, to_asset_id, relation)
  WHERE deleted_at IS NULL;

CREATE INDEX asset_relationships_from_idx
  ON asset_relationships (tenant_id, from_asset_id) WHERE deleted_at IS NULL;
CREATE INDEX asset_relationships_to_idx
  ON asset_relationships (tenant_id, to_asset_id) WHERE deleted_at IS NULL;
CREATE INDEX asset_relationships_client_idx
  ON asset_relationships (tenant_id, client_id) WHERE deleted_at IS NULL;
