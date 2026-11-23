-- One table for "where the how-to lives", instead of one per thing that has
-- a how-to.
--
-- Migration 010 gave standards a links table. Migration 012 gave plan
-- inclusions a near-identical one. Systems want a third and processes will
-- want a fourth, and four tables of the same five columns is four places to
-- fix the next time a link needs to point at something new.
--
-- `subject_systems` from migration 021 already proved the shape: a subject
-- type and a subject id, so anything can carry the attachment. This is the
-- same idea for links.
--
-- Both old tables are empty, locally and as far as anybody knows in
-- production, which is why this is cheap today. It does not assume that:
-- every row is copied across before either table is dropped, so a link
-- somebody wrote between this being written and being deployed survives.

CREATE TABLE subject_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),

  subject_type text NOT NULL,
  subject_id   uuid NOT NULL,

  -- Where the how-to actually lives.
  kind         text NOT NULL,
  -- In our words, not the target's. "How we onboard a Ninja agent" beats
  -- the title of whatever article it happens to point at today.
  label        text NOT NULL,
  url          text,
  process_template_id uuid REFERENCES process_templates (id),
  standard_id  uuid REFERENCES standards (id),
  -- Added here because documents exist now. Migration 010 had nowhere for
  -- this to point, so 'document' meant a url to somewhere else.
  document_id  uuid REFERENCES documents (id),

  position     integer NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,

  CONSTRAINT subject_links_subject_check
    CHECK (subject_type IN (
      'standard', 'plan_feature', 'system', 'process_template',
      'process_template_step', 'onboarding_template_step', 'client'
    )),

  CONSTRAINT subject_links_kind_check
    CHECK (kind IN ('kb', 'process', 'standard', 'document', 'system', 'url')),

  -- A link that points nowhere is worse than no link, because somebody
  -- trusts it. Each kind has to carry the thing it claims to point at.
  CONSTRAINT subject_links_target_check CHECK (
    (kind = 'process' AND process_template_id IS NOT NULL)
    OR (kind = 'standard' AND standard_id IS NOT NULL)
    OR (kind = 'document' AND (document_id IS NOT NULL OR url IS NOT NULL))
    OR (kind IN ('kb', 'system', 'url') AND url IS NOT NULL)
  )
);

CREATE INDEX subject_links_subject_idx
  ON subject_links (tenant_id, subject_type, subject_id)
  WHERE deleted_at IS NULL;

-- The same label against the same subject twice is a copy and paste, not a
-- second link.
CREATE UNIQUE INDEX subject_links_one_label
  ON subject_links (subject_type, subject_id, lower(label))
  WHERE deleted_at IS NULL;

-- --- everything that was already written, carried across --------------------

INSERT INTO subject_links
  (tenant_id, subject_type, subject_id, kind, label, url,
   process_template_id, position, created_at, deleted_at)
SELECT tenant_id, 'standard', standard_id, kind, label, url,
       process_template_id, position, created_at, deleted_at
  FROM standard_links;

INSERT INTO subject_links
  (tenant_id, subject_type, subject_id, kind, label, url,
   process_template_id, standard_id, position, created_at, deleted_at)
SELECT tenant_id, 'plan_feature', feature_id, kind, label, url,
       process_template_id, standard_id, position, created_at, deleted_at
  FROM feature_links;

DROP TABLE standard_links;
DROP TABLE feature_links;
