-- Phase 5. Who is accountable, who is responsible, and in which system.
--
-- Three things that kept turning up separately and are really one idea:
--
--   The monthly managed services report: the Technical Account Manager is
--   accountable and responsible.
--
--   The quarterly security review: the TAM is accountable for delivery and
--   the Security team are responsible for doing it.
--
--   And both of them happen in a system. EDR is implemented in Huntress.
--   Reporting comes out of ECPPro. A step that does not name the system is a
--   step somebody has to ask about.
--
-- RACI's own rule is worth enforcing rather than merely documenting:
-- **exactly one accountable**. If two people are accountable, nobody is. The
-- unique index below is that rule, in the only place it cannot be argued
-- with. Responsible can be several, because work is often shared.

-- --- teams ------------------------------------------------------------------
--
-- Migration 013 created onboarding_roles, and it was already a list of teams
-- rather than anything specific to onboarding: Account Manager, Engineer,
-- Security, Service Desk, Billing. Now that plans and standards need the same
-- list, having an "onboarding" table answer "who owns the security review"
-- would be a name nobody could read. So it becomes `teams`, keeping its ids
-- so nothing has to be rewritten, and onboarding points at the new name.

CREATE TABLE teams (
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

CREATE UNIQUE INDEX teams_key
  ON teams (tenant_id, key)
  WHERE deleted_at IS NULL;

-- Carried across with their ids, so the onboarding steps that point at them
-- keep pointing at the same thing.
INSERT INTO teams (id, tenant_id, key, name, description, position,
                   version, created_at, updated_at, deleted_at)
SELECT id, tenant_id, key, name, description, position,
       version, created_at, updated_at, deleted_at
  FROM onboarding_roles;

-- The one Glyn named that was missing. A TAM is not the same as an account
-- manager: one owns the relationship, the other owns the technical outcome.
INSERT INTO teams (tenant_id, key, name, description, position)
SELECT id, 'tam', 'Technical Account Manager',
       'Owns the technical outcome for a client: the reviews, the roadmap and whether what was promised is actually happening.',
       15
  FROM tenants
 WHERE NOT EXISTS (
   SELECT 1 FROM teams t WHERE t.tenant_id = tenants.id AND t.key = 'tam' AND t.deleted_at IS NULL
 );

ALTER TABLE onboarding_template_steps
  DROP CONSTRAINT onboarding_template_steps_role_id_fkey;
ALTER TABLE onboarding_template_steps
  ADD CONSTRAINT onboarding_template_steps_role_id_fkey
  FOREIGN KEY (role_id) REFERENCES teams (id);

ALTER TABLE client_onboarding_steps
  DROP CONSTRAINT client_onboarding_steps_role_id_fkey;
ALTER TABLE client_onboarding_steps
  ADD CONSTRAINT client_onboarding_steps_role_id_fkey
  FOREIGN KEY (role_id) REFERENCES teams (id);

DROP TABLE onboarding_roles;

-- --- systems ----------------------------------------------------------------
--
-- The tools the work actually happens in. Seeded only with the ones named in
-- Lindentech's own documents: the Cyber-First plan guide, the Bourkes
-- assessment and what Glyn has said. Nothing invented, and the list is
-- editable because it changes every year.

CREATE TABLE systems (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  vendor      text,
  -- What it is for, in a sentence. "Reporting", "EDR", "RMM".
  purpose     text,
  url         text,
  position    integer NOT NULL DEFAULT 0,
  retired_at  timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX systems_key
  ON systems (tenant_id, key)
  WHERE deleted_at IS NULL;

INSERT INTO systems (tenant_id, key, name, vendor, purpose, position)
SELECT id, v.key, v.name, v.vendor, v.purpose, v.position
  FROM tenants, (VALUES
    ('halo',       'HaloPSA',                      'Halo',      'Tickets, clients, assets and agreements', 10),
    ('ninja',      'NinjaRMM',                     'NinjaOne',  'RMM: monitoring, patching and remote support', 20),
    ('intune',     'Microsoft Intune',             'Microsoft', 'Device management, compliance and deployment', 30),
    ('entra',      'Microsoft Entra',              'Microsoft', 'Identity, MFA and Conditional Access', 40),
    ('defender-p1','Microsoft Defender for Endpoint P1', 'Microsoft', 'Endpoint protection', 50),
    ('defender-o365','Microsoft Defender for Office 365 P1', 'Microsoft', 'Anti-phishing, Safe Links and Attachments', 60),
    ('huntress',   'Huntress',                     'Huntress',  'Managed EDR and 24x7 SOC', 70),
    ('ecppro',     'ECPPro',                       NULL,        'Reporting', 80),
    ('unifi',      'Unifi',                        'Ubiquiti',  'Network, wireless and site security', 90),
    ('meraki',     'Meraki',                       'Cisco',     'Firewalls and network', 100),
    ('sharepoint', 'SharePoint',                   'Microsoft', 'Documents and site photos', 110),
    ('xero',       'Xero',                         'Xero',      'Invoicing and accounts', 120)
  ) AS v(key, name, vendor, purpose, position)
 WHERE NOT EXISTS (
   SELECT 1 FROM systems s WHERE s.tenant_id = tenants.id AND s.key = v.key AND s.deleted_at IS NULL
 );

-- --- who is accountable, and who is responsible -----------------------------
--
-- One table rather than a column pair on five others, because the answer is
-- the same shape everywhere and the screens are the same screen. The cost is
-- no foreign key on subject_id, which is why subject_type is constrained and
-- why nothing here is ever read without its subject.

CREATE TABLE responsibilities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  subject_type text NOT NULL,
  subject_id   uuid NOT NULL,

  kind        text NOT NULL,
  team_id     uuid REFERENCES teams (id),
  -- A named person where one is named. A team is the usual answer, because
  -- people change and the work does not.
  user_id     uuid REFERENCES users (id),

  -- Why them, where it is not obvious. Optional: unlike an override, this is
  -- a statement of who does the work rather than a departure from a standard.
  note        text,

  created_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT responsibilities_kind_check
    CHECK (kind IN ('accountable', 'responsible')),
  CONSTRAINT responsibilities_subject_check
    CHECK (subject_type IN (
      'plan_feature', 'standard', 'process_template', 'process_template_step',
      'onboarding_template_step', 'client'
    )),
  -- A row that names nobody is not a row.
  CONSTRAINT responsibilities_who_check
    CHECK (team_id IS NOT NULL OR user_id IS NOT NULL)
);

-- RACI's own rule, in the one place it cannot be argued with. Two accountable
-- means nobody is accountable.
CREATE UNIQUE INDEX responsibilities_one_accountable
  ON responsibilities (subject_type, subject_id)
  WHERE deleted_at IS NULL AND kind = 'accountable';

-- The same team is not responsible for the same thing twice.
CREATE UNIQUE INDEX responsibilities_one_per_team
  ON responsibilities (subject_type, subject_id, kind, team_id)
  WHERE deleted_at IS NULL AND team_id IS NOT NULL;

CREATE UNIQUE INDEX responsibilities_one_per_user
  ON responsibilities (subject_type, subject_id, kind, user_id)
  WHERE deleted_at IS NULL AND user_id IS NOT NULL;

CREATE INDEX responsibilities_subject_idx
  ON responsibilities (subject_type, subject_id)
  WHERE deleted_at IS NULL;

CREATE INDEX responsibilities_team_idx
  ON responsibilities (team_id)
  WHERE deleted_at IS NULL;

-- --- which systems the work happens in --------------------------------------

CREATE TABLE subject_systems (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  subject_type text NOT NULL,
  subject_id   uuid NOT NULL,
  system_id    uuid NOT NULL REFERENCES systems (id),

  -- What it is used for here. The same system is the evidence for one
  -- standard and the place the work happens for another.
  purpose     text,

  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT subject_systems_subject_check
    CHECK (subject_type IN (
      'plan_feature', 'standard', 'process_template', 'process_template_step',
      'onboarding_template_step', 'client'
    ))
);

CREATE UNIQUE INDEX subject_systems_one
  ON subject_systems (subject_type, subject_id, system_id)
  WHERE deleted_at IS NULL;

CREATE INDEX subject_systems_subject_idx
  ON subject_systems (subject_type, subject_id)
  WHERE deleted_at IS NULL;

-- --- a client's team and account manager ------------------------------------
--
-- An MSP's teams look after different clients. Without this, every screen
-- shows all 65 and everybody scrolls past 60 of them to find their own.

ALTER TABLE clients
  ADD COLUMN team_id uuid REFERENCES teams (id);

ALTER TABLE clients
  ADD COLUMN account_manager_user_id uuid REFERENCES users (id);

ALTER TABLE clients
  ADD COLUMN tam_user_id uuid REFERENCES users (id);

CREATE INDEX clients_team_idx
  ON clients (tenant_id, team_id)
  WHERE deleted_at IS NULL;

CREATE INDEX clients_account_manager_idx
  ON clients (tenant_id, account_manager_user_id)
  WHERE deleted_at IS NULL;
