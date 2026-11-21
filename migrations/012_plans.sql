-- Phase 5. Lindentech's plans, and the matrix of what each one includes.
--
-- A technician on a ticket needs one question answered quickly: does this
-- client get this. Today that answer lives in a sales document, which means
-- it is either out of date or nobody can find it.
--
--   plans                  Lindentech's plans
--   plan_feature_groups    how the matrix is banded down the left
--   plan_features          one row per thing you can get
--   plan_feature_values    the cell: tick, cross, optional or add-on
--   feature_links          to a process, a standard or a document
--   client_plans           which plans a client actually holds
--
-- The matrix is features down the side and plans across the top, which is
-- the licensing grid shape everybody already reads.
--
-- A feature linked to a standard is what lets an assessment say "their plan
-- includes this, confirm it is actually in place" rather than making
-- somebody type it again. It is a suggestion. A person still confirms.

CREATE TABLE plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  summary     text,
  -- Who it is for, in a sentence a technician can repeat.
  audience    text,

  position    integer NOT NULL DEFAULT 0,
  -- A plan nobody sells any more still has clients on it, so it is retired
  -- rather than deleted.
  retired_at  timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX plans_key
  ON plans (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE TABLE plan_feature_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  name        text NOT NULL,
  -- Groups line up with technology domains where they can, so the matrix
  -- and the documentation are filed the same way.
  domain_id   uuid REFERENCES technology_domains (id),
  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE TABLE plan_features (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  group_id    uuid REFERENCES plan_feature_groups (id),
  domain_id   uuid REFERENCES technology_domains (id),

  key         text NOT NULL,
  name        text NOT NULL,
  description text,

  -- The standard this inclusion is evidence for, if any. This is the join
  -- that lets a plan pre-answer part of an assessment.
  standard_id uuid REFERENCES standards (id),

  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX plan_features_key
  ON plan_features (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE INDEX plan_features_group_idx
  ON plan_features (group_id, position)
  WHERE deleted_at IS NULL;

CREATE TABLE plan_feature_values (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  plan_id     uuid NOT NULL REFERENCES plans (id),
  feature_id  uuid NOT NULL REFERENCES plan_features (id),

  -- A cell with no row is undecided, which is not the same as a cross. The
  -- matrix says so rather than drawing a cross by default.
  included    text NOT NULL,
  -- What they get, where a tick is not specific enough. "Business Premium",
  -- "up to 10 devices", "quarterly".
  detail      text,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT plan_feature_values_included_check
    CHECK (included IN ('yes', 'no', 'optional', 'addon'))
);

CREATE UNIQUE INDEX plan_feature_values_one_per_cell
  ON plan_feature_values (plan_id, feature_id)
  WHERE deleted_at IS NULL;

CREATE TABLE feature_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  feature_id  uuid NOT NULL REFERENCES plan_features (id),

  kind        text NOT NULL,
  label       text NOT NULL,
  url         text,
  process_template_id uuid REFERENCES process_templates (id),
  standard_id uuid REFERENCES standards (id),

  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT feature_links_kind_check
    CHECK (kind IN ('kb', 'process', 'standard', 'document', 'url')),
  CONSTRAINT feature_links_target_check CHECK (
    (kind = 'process' AND process_template_id IS NOT NULL)
    OR (kind = 'standard' AND standard_id IS NOT NULL)
    OR (kind IN ('kb', 'document', 'url') AND url IS NOT NULL)
  )
);

CREATE INDEX feature_links_feature_idx
  ON feature_links (feature_id, position)
  WHERE deleted_at IS NULL;

CREATE TABLE client_plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  plan_id     uuid NOT NULL REFERENCES plans (id),

  started_on  date,
  -- Ended rather than deleted, because what a client had last March is a
  -- question somebody will ask.
  ended_on    date,
  note        text,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX client_plans_one_current
  ON client_plans (client_id, plan_id)
  WHERE deleted_at IS NULL AND ended_on IS NULL;

CREATE INDEX client_plans_plan_idx
  ON client_plans (plan_id)
  WHERE deleted_at IS NULL AND ended_on IS NULL;
