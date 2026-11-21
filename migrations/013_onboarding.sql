-- Phase 5. Onboarding a client, and who does what.
--
-- A client onboarding is the one process where the cost of forgetting a step
-- is paid for months afterwards, usually by somebody who was not there. It
-- is also the moment every other thing in VersionFour gets created: the
-- documentation, the standards exceptions, the plan, the asset mapping.
--
--   onboarding_roles           account manager, engineer, security, billing
--   onboarding_templates       the standard onboarding, owned by Lindentech
--   onboarding_template_steps  what has to happen, in order, and whose job
--   client_onboardings         one run, for one client
--   client_onboarding_steps    the snapshot, and what actually happened
--
-- The run snapshots its steps at the start, the same rule as a checklist
-- run. Editing the template halfway through an onboarding must not change
-- what somebody has already signed off, or add a step they never saw.

CREATE TABLE onboarding_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  description text,
  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX onboarding_roles_key
  ON onboarding_roles (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE TABLE onboarding_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  summary     text,
  published_at timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX onboarding_templates_key
  ON onboarding_templates (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE TABLE onboarding_template_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  template_id uuid NOT NULL REFERENCES onboarding_templates (id),

  -- Banded by stage so a 60 step onboarding is navigable.
  stage       text NOT NULL DEFAULT 'general',
  position    integer NOT NULL,
  title       text NOT NULL,
  detail      text,
  required    boolean NOT NULL DEFAULT true,

  -- Whose job. A step with no role is a step nobody does.
  role_id     uuid REFERENCES onboarding_roles (id),
  domain_id   uuid REFERENCES technology_domains (id),

  -- Where the how-to lives. An onboarding step that says "set up backups"
  -- and links to nothing is a reminder, not an instruction.
  process_template_id uuid REFERENCES process_templates (id),
  standard_id uuid REFERENCES standards (id),

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE INDEX onboarding_template_steps_template_idx
  ON onboarding_template_steps (template_id, position)
  WHERE deleted_at IS NULL;

CREATE TABLE client_onboardings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  template_id uuid REFERENCES onboarding_templates (id),

  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'in_progress',
  owner_user_id uuid REFERENCES users (id),
  started_at  timestamptz NOT NULL DEFAULT now(),
  target_date date,
  completed_at timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT client_onboardings_status_check
    CHECK (status IN ('in_progress', 'complete', 'abandoned'))
);

CREATE INDEX client_onboardings_client_idx
  ON client_onboardings (client_id, started_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE client_onboarding_steps (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  onboarding_id uuid NOT NULL REFERENCES client_onboardings (id),
  -- Null where the step was added for this client after the run started.
  template_step_id uuid REFERENCES onboarding_template_steps (id),

  -- The snapshot. What this step said when the run started.
  stage       text NOT NULL DEFAULT 'general',
  position    integer NOT NULL,
  title       text NOT NULL,
  detail      text,
  required    boolean NOT NULL DEFAULT true,
  role_id     uuid REFERENCES onboarding_roles (id),
  domain_id   uuid REFERENCES technology_domains (id),
  process_template_id uuid REFERENCES process_templates (id),
  standard_id uuid REFERENCES standards (id),

  -- What actually happened. Blocked is a real state and is the one worth
  -- seeing on a completion report.
  state       text NOT NULL DEFAULT 'pending',
  -- Skipping and blocking both need a reason, the same rule as an override.
  note        text,
  assignee_user_id uuid REFERENCES users (id),
  settled_by  uuid REFERENCES users (id),
  settled_at  timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT client_onboarding_steps_state_check
    CHECK (state IN ('pending', 'done', 'skipped', 'blocked')),
  CONSTRAINT client_onboarding_steps_reason_check CHECK (
    state IN ('pending', 'done') OR note IS NOT NULL
  )
);

CREATE INDEX client_onboarding_steps_run_idx
  ON client_onboarding_steps (onboarding_id, position)
  WHERE deleted_at IS NULL;

-- --- the roles --------------------------------------------------------------
--
-- A starting list. Editable, because who does what in an onboarding is a
-- business decision and this one belongs to Lindentech today and to
-- somebody else tomorrow.

INSERT INTO onboarding_roles (tenant_id, key, name, description, position) VALUES
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'account-manager', 'Account Manager',
   'Owns the relationship and the commercial conversation. Confirms the plan, the sites and who signs off.', 10),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'onboarding-lead', 'Onboarding Lead',
   'Owns the onboarding end to end and is the person who says it is finished.', 20),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'engineer', 'Engineer',
   'Does the technical work: tooling deployed, documentation captured, standards assessed.', 30),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'security', 'Security',
   'Identity, MFA, Conditional Access, endpoint protection and the baseline.', 40),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'service-desk', 'Service Desk',
   'Takes the handover. If they were not told, the onboarding did not finish.', 50),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'billing', 'Billing',
   'Contract, agreement and invoicing set up and reconciled.', 60);
