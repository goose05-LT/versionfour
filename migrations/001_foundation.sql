-- Phase 0. The tenant spine.
--
-- VersionFour launches for Lindentech alone and may stay that way. The
-- tenant_id column still goes in from here, because adding it later means
-- editing every query in the codebase on the same afternoon.

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL,
  name        text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

-- Nothing is hard deleted, so unique indexes are qualified.
CREATE UNIQUE INDEX tenants_slug_key
  ON tenants (lower(slug))
  WHERE deleted_at IS NULL;

-- The tenant this deployment serves. Lindentech's own organisation, not a
-- client record, and the only row seeded anywhere in this schema.
INSERT INTO tenants (id, slug, name)
VALUES ('6d6f1d42-0001-4000-8000-00000000f4f4', 'lindentech', 'Lindentech')
ON CONFLICT DO NOTHING;
