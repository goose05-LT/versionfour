-- What the catalogue gave this tenant, and at what version.
--
-- Glyn, 26/11/2026: one deployment per tenant, with a global
-- catalogue of standards, knowledge and processes that a tenant gets
-- when it signs up, and more of it when it connects an integration.
-- See docs/MULTI_TENANT.md.
--
-- Today's seeds are already a catalogue. They are written as
-- migrations, pinned to the literal Lindentech tenant id, and
-- impossible to change without writing another migration. A second
-- tenant created right now would come up half furnished: it would get
-- systems and teams, which are seeded FROM tenants, and none of the
-- technology domains, standards, onboarding roles or plan groups,
-- which are pinned.
--
-- So the catalogue moves out of migrations and into files in the
-- repository, applied by a provisioning function. The content is
-- versioned in git, where changing it is a commit rather than a
-- migration, and on a deployment per tenant it ships with the build
-- exactly as the seeds do now.
--
-- This table is the ledger. It does not hold the catalogue.

CREATE TABLE catalogue_applied (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),

  -- What kind of thing, and its stable key in the catalogue:
  -- ('standard', 'edr-coverage'), ('system', 'huntress').
  kind          text NOT NULL,
  catalogue_key text NOT NULL,

  -- The version of the catalogue item that was applied. The master
  -- moving to 3 while a tenant sits at 2 is an offer to update, never
  -- a silent overwrite: hand written beats imported, and this is the
  -- column that lets the two be told apart.
  version       integer NOT NULL,

  -- The row it became, so provenance is a join rather than a column
  -- on six tables. Null when the item was applied and the row has
  -- since been deleted, which is a tenant's right and not an error.
  subject_id    uuid,

  -- Whether the tenant has changed their copy since. Set when an
  -- update is offered and declined, or when a difference is noticed.
  -- Null means nobody has looked.
  diverged_at   timestamptz,

  applied_at    timestamptz NOT NULL DEFAULT now(),

  version_row   integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- One application per item per tenant. Provisioning runs again safely:
-- an item already applied is skipped rather than duplicated, which is
-- what makes it safe to run on every boot of a new deployment.
CREATE UNIQUE INDEX catalogue_applied_once
  ON catalogue_applied (tenant_id, kind, catalogue_key)
  WHERE deleted_at IS NULL;

CREATE INDEX catalogue_applied_subject_idx
  ON catalogue_applied (tenant_id, subject_id)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE catalogue_applied IS
  'A ledger of catalogue items given to a tenant. The catalogue itself lives in files in the repository, not here: on a deployment per tenant it ships with the build, the same way the seeds it replaces do.';


-- Whether a tenant has been furnished at all.
--
-- Without this, provisioning cannot tell a brand new tenant from one
-- whose administrator has deliberately deleted every standard, and
-- would helpfully put them all back.

ALTER TABLE tenants ADD COLUMN provisioned_at timestamptz;

-- The tenant seeded in migration 001 was furnished by migrations 010
-- through 034, so it counts as provisioned. Backfilled by name rather
-- than assumed for every row, because a second tenant may already
-- exist by the time this runs somewhere else.
UPDATE tenants SET provisioned_at = created_at
 WHERE slug = 'lindentech' AND provisioned_at IS NULL AND deleted_at IS NULL;

COMMENT ON COLUMN tenants.provisioned_at IS
  'When the catalogue was first applied. NULL means a tenant that has never been furnished, which is not the same as one whose administrator has deleted everything.';
