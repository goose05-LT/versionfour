-- Phase 4, first pass. Processes and checklists.
--
-- Lindentech sets a standard process once. A client either follows it, adds
-- to it, or overrides a step. That is inheritance, and inheritance is where
-- this kind of feature usually goes wrong, so the shape is deliberate:
--
--   process_templates       the standard, owned by Lindentech
--   client_processes        a client following one, or a client-only process
--   client_process_steps    ONLY what this client does differently
--
-- A client that follows the standard exactly has no rows in the third
-- table. That is what makes a change to the standard show up everywhere it
-- should, and nowhere somebody has already decided otherwise.

CREATE TABLE process_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  summary     text,
  -- What this is for, so a list of twenty is navigable.
  category    text NOT NULL DEFAULT 'general',

  -- A template nobody has published yet is not inherited by anybody.
  published_at timestamptz,
  body        jsonb NOT NULL DEFAULT '{}'::jsonb,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX process_templates_key
  ON process_templates (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE TABLE process_template_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  template_id uuid NOT NULL REFERENCES process_templates (id),

  -- Spaced so a client can insert between two standard steps without
  -- renumbering anything Lindentech owns.
  position    integer NOT NULL,
  title       text NOT NULL,
  detail      text,
  required    boolean NOT NULL DEFAULT true,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE INDEX process_template_steps_template_idx
  ON process_template_steps (template_id, position)
  WHERE deleted_at IS NULL;

-- A client following a standard process, or running one of its own.
-- template_id NULL means a process that exists only for this client.
CREATE TABLE client_processes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  template_id uuid REFERENCES process_templates (id),

  -- Null means "whatever the template is called". A client renaming it is
  -- itself an override, and is stored here rather than inferred.
  name        text,
  summary     text,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX client_processes_template_key
  ON client_processes (tenant_id, client_id, template_id)
  WHERE deleted_at IS NULL AND template_id IS NOT NULL;

CREATE INDEX client_processes_client_idx
  ON client_processes (tenant_id, client_id)
  WHERE deleted_at IS NULL;

-- ONLY what this client does differently. A client following the standard
-- exactly has nothing here.
CREATE TABLE client_process_steps (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants (id),
  client_process_id uuid NOT NULL REFERENCES client_processes (id),

  -- Set: this row changes or removes that standard step.
  -- Null: this is a step that exists only for this client.
  template_step_id  uuid REFERENCES process_template_steps (id),

  --   override : the standard step, done differently here
  --   remove   : the standard step, not done here
  --   extra    : a step only this client does
  action          text NOT NULL,

  position        integer,
  title           text,
  detail          text,
  required        boolean,

  -- An override is a decision with a reason and an author, not a divergence
  -- nobody can explain later.
  reason          text NOT NULL,
  decided_by      uuid REFERENCES users (id),
  decided_at      timestamptz NOT NULL DEFAULT now(),

  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,

  CONSTRAINT client_process_steps_action_check
    CHECK (action IN ('override', 'remove', 'extra')),
  -- An override or a removal must name the standard step it acts on; an
  -- extra must not, because there is nothing to act on.
  CONSTRAINT client_process_steps_target_check CHECK (
    (action IN ('override', 'remove') AND template_step_id IS NOT NULL)
    OR (action = 'extra' AND template_step_id IS NULL AND position IS NOT NULL)
  )
);

-- One decision per standard step. Two different answers about the same step
-- is not a state anybody can read.
CREATE UNIQUE INDEX client_process_steps_one_per_step
  ON client_process_steps (client_process_id, template_step_id)
  WHERE deleted_at IS NULL AND template_step_id IS NOT NULL;

CREATE INDEX client_process_steps_process_idx
  ON client_process_steps (client_process_id)
  WHERE deleted_at IS NULL;

-- Somebody actually doing the process once.
CREATE TABLE checklist_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants (id),
  client_id         uuid NOT NULL REFERENCES clients (id),
  client_process_id uuid NOT NULL REFERENCES client_processes (id),

  -- What the process looked like when this run started. A template edited
  -- halfway through a run must not change what somebody already ticked, and
  -- must not silently add a step they never saw.
  steps_snapshot    jsonb NOT NULL DEFAULT '[]'::jsonb,

  label             text,
  started_by        uuid REFERENCES users (id),
  started_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz,
  abandoned_at      timestamptz,

  version           integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);

CREATE INDEX checklist_runs_client_idx
  ON checklist_runs (tenant_id, client_id, started_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE checklist_run_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  run_id      uuid NOT NULL REFERENCES checklist_runs (id),

  -- The step as it was in the snapshot, not a foreign key, because the step
  -- may be edited or removed while a run is open and the run must still
  -- read as what somebody actually did.
  step_ref    text NOT NULL,
  position    integer NOT NULL,
  title       text NOT NULL,

  ticked_at   timestamptz,
  ticked_by   uuid REFERENCES users (id),
  -- Skipping is a result, and a different one from not having got there.
  skipped_at  timestamptz,
  skip_reason text,
  note        text,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT checklist_run_items_not_both
    CHECK (NOT (ticked_at IS NOT NULL AND skipped_at IS NOT NULL))
);

CREATE UNIQUE INDEX checklist_run_items_step
  ON checklist_run_items (run_id, step_ref);

CREATE INDEX checklist_run_items_run_idx
  ON checklist_run_items (run_id, position);
