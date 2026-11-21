-- Phase 5. Technology domains, the standards library, and client alignment.
--
-- Lindentech holds a gold standard for how a client's IT should be built.
-- A client is assessed against it, the gaps are weighted, and the result is
-- one number a non-technical person can act on.
--
--   technology_domains   the fourteen, shared with documents and initiatives
--   standards            the library: why, how to assess, link, weight
--   standard_links       to a KB article, a process, or a document
--   client_standards     ONLY what this client does differently
--   assessments          one per client per point in time
--   assessment_items     the rating, the comment, and a snapshot of the standard
--   initiatives          a finding somebody is going to do something about
--
-- Same shape as processes one level across: a client that follows the
-- standard has no row in client_standards, so an edit to a standard reaches
-- everybody who inherits it and nobody who already decided otherwise.

-- --- the domains ------------------------------------------------------------

CREATE TABLE technology_domains (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  -- What belongs here and, where it matters, what does not. The boundary is
  -- the whole point: a weighted score double counts an overlap.
  description text,
  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX technology_domains_key
  ON technology_domains (tenant_id, key)
  WHERE deleted_at IS NULL;

-- --- the standards library --------------------------------------------------

CREATE TABLE standards (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  domain_id     uuid NOT NULL REFERENCES technology_domains (id),

  key           text NOT NULL,
  title         text NOT NULL,

  -- Our reason, in our words. Without this a standard is somebody else's
  -- opinion and nobody can defend it to a client.
  why           text,
  -- The guide. How you actually decide the rating.
  how_to_assess text,
  -- Which system holds the evidence, named on screen so a disagreement has
  -- somewhere to go.
  evidence_system text,

  -- How much being out of alignment costs. 1 to 5.
  weight        integer NOT NULL DEFAULT 3,

  -- The wording for each rating, so two assessors reach the same answer.
  satisfactory_descriptor    text,
  needs_attention_descriptor text,
  at_risk_descriptor         text,

  -- Which connector could answer this later. Null means it stays manual.
  -- A suggestion is still only a suggestion: a person confirms the rating.
  auto_source   text,

  position      integer NOT NULL DEFAULT 0,
  -- A standard nobody has published is not assessed against.
  published_at  timestamptz,

  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  CONSTRAINT standards_weight_check CHECK (weight BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX standards_key
  ON standards (tenant_id, key)
  WHERE deleted_at IS NULL;

CREATE INDEX standards_domain_idx
  ON standards (domain_id, position)
  WHERE deleted_at IS NULL;

CREATE TABLE standard_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  standard_id uuid NOT NULL REFERENCES standards (id),

  -- Where the how-to actually lives.
  kind        text NOT NULL,
  label       text NOT NULL,
  url         text,
  process_template_id uuid REFERENCES process_templates (id),

  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT standard_links_kind_check
    CHECK (kind IN ('kb', 'process', 'document', 'url')),
  -- A process link points at a process. Anything else needs a url. A link
  -- that points nowhere is worse than no link, because somebody trusts it.
  CONSTRAINT standard_links_target_check CHECK (
    (kind = 'process' AND process_template_id IS NOT NULL)
    OR (kind <> 'process' AND url IS NOT NULL)
  )
);

CREATE INDEX standard_links_standard_idx
  ON standard_links (standard_id, position)
  WHERE deleted_at IS NULL;

-- --- what a client does differently -----------------------------------------

CREATE TABLE client_standards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  standard_id uuid NOT NULL REFERENCES standards (id),

  -- exclude: this standard does not apply here.
  -- override: it applies, differently.
  action      text NOT NULL,

  -- Never optional. An exception nobody can explain later is a gap with
  -- paperwork.
  reason      text NOT NULL,
  -- What we are going to do about it, if anything. Null is a real answer and
  -- means nobody has decided yet, which is worth seeing.
  remediation text,

  -- Override fields. Null means inherit the standard's.
  title         text,
  why           text,
  how_to_assess text,
  weight        integer,

  decided_by  uuid REFERENCES users (id),
  decided_at  timestamptz NOT NULL DEFAULT now(),

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT client_standards_action_check
    CHECK (action IN ('exclude', 'override')),
  CONSTRAINT client_standards_weight_check
    CHECK (weight IS NULL OR weight BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX client_standards_one_per_standard
  ON client_standards (client_id, standard_id)
  WHERE deleted_at IS NULL;

-- --- the assessment ---------------------------------------------------------

CREATE TABLE assessments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),

  title       text NOT NULL,
  status      text NOT NULL DEFAULT 'draft',
  assessed_on date NOT NULL DEFAULT current_date,
  assessor_user_id uuid REFERENCES users (id),

  -- Written at publish, so the number on an old assessment is the number it
  -- was published with, not what today's weights would make of it.
  alignment_score numeric(5,2),
  coverage        numeric(5,2),
  published_at    timestamptz,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT assessments_status_check
    CHECK (status IN ('draft', 'published'))
);

CREATE INDEX assessments_client_idx
  ON assessments (client_id, assessed_on DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE assessment_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  assessment_id uuid NOT NULL REFERENCES assessments (id),
  standard_id   uuid NOT NULL REFERENCES standards (id),
  domain_id     uuid NOT NULL REFERENCES technology_domains (id),

  -- NULL means nobody has looked yet. 'not_applicable' means somebody looked
  -- and this client has no printers. They are opposite facts and the scoring
  -- treats them differently: one lowers coverage, the other leaves the
  -- standard out of the sum entirely.
  rating        text,
  comment       text,

  -- Where the rating came from. A connector may suggest; a person confirms.
  source        text NOT NULL DEFAULT 'manual',
  suggested_rating text,
  suggested_reason text,
  suggested_at  timestamptz,

  rated_by      uuid REFERENCES users (id),
  rated_at      timestamptz,

  -- The standard as it was on the day. Editing a standard in January must
  -- not rewrite what November's assessment said, or the trend is fiction.
  title_at_time         text NOT NULL,
  why_at_time           text,
  how_to_assess_at_time text,
  weight_at_time        integer NOT NULL,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT assessment_items_rating_check
    CHECK (rating IS NULL OR rating IN
      ('satisfactory', 'needs_attention', 'at_risk', 'not_applicable')),
  CONSTRAINT assessment_items_suggested_check
    CHECK (suggested_rating IS NULL OR suggested_rating IN
      ('satisfactory', 'needs_attention', 'at_risk', 'not_applicable')),
  CONSTRAINT assessment_items_source_check
    CHECK (source IN ('manual', 'suggested', 'confirmed'))
);

CREATE UNIQUE INDEX assessment_items_one_per_standard
  ON assessment_items (assessment_id, standard_id)
  WHERE deleted_at IS NULL;

-- --- initiatives ------------------------------------------------------------

CREATE TABLE initiatives (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  domain_id   uuid REFERENCES technology_domains (id),

  title       text NOT NULL,
  -- What we found.
  summary     text,
  -- What we propose doing about it.
  recommendation text,

  status      text NOT NULL DEFAULT 'proposed',
  priority    integer NOT NULL DEFAULT 3,
  estimated_hours numeric(7,2),

  -- Where it came from. An initiative raised out of thin air is a sales
  -- idea; one that carries its finding is a recommendation.
  assessment_item_id uuid REFERENCES assessment_items (id),
  client_standard_id uuid REFERENCES client_standards (id),

  -- Filled once it has been quoted. Quotory is a later connector; this is
  -- the hook, not the integration.
  quote_ref   text,

  created_by  uuid REFERENCES users (id),
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  CONSTRAINT initiatives_status_check
    CHECK (status IN ('proposed', 'approved', 'scheduled', 'done', 'declined')),
  CONSTRAINT initiatives_priority_check
    CHECK (priority BETWEEN 1 AND 5)
);

CREATE INDEX initiatives_client_idx
  ON initiatives (client_id, status, priority)
  WHERE deleted_at IS NULL;

-- --- the fourteen domains ---------------------------------------------------
--
-- From Lindentech's own assessment. Three overlaps were settled on
-- 21/11/2026 and the boundary is written into the description, because an
-- overlap that is only in somebody's head comes back as a double count.
--
--   MFA and Conditional Access go to Security, not Identity. Glyn's call.
--   Lifecycle stays with the domain that manages the device. Devices and
--     Hardware Lifecycle keeps what no device domain owns: before it arrives
--     and after it leaves.
--   Business Collaboration Platform is the platform. The identity question
--     that was filed under it is renamed to Identity source of truth and
--     stays in Identity and Access Management.

INSERT INTO technology_domains (tenant_id, key, name, description, position) VALUES
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'identity', 'Identity and Access Management',
   'Where identity comes from and who can use it. Source of truth, joiners movers and leavers, privileged access, SSO and access reviews. MFA and Conditional Access are enforcement and live in Security.', 10),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'endpoints', 'Endpoints',
   'User devices: supported OS, join model, management, provisioning, patching, encryption and baseline posture. A device''s age and health belong here too, because the domain that manages a device owns its lifecycle.', 20),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'network', 'Network and Internet',
   'Connectivity, perimeter, segmentation, wireless and the operational manageability of the network, including the lifecycle of the network gear itself.', 30),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'servers', 'Servers and Core Infrastructure',
   'On-prem and core compute: supported platforms, virtualisation, patching, monitoring, secure administration, power protection and server hardware lifecycle.', 40),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'cloud', 'Cloud Platforms',
   'Azure, AWS and other hosted infrastructure. Tenancy, governance, cost, resilience and who can change what.', 50),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'collaboration', 'Business Collaboration Platform',
   'The platform itself: Microsoft 365 or Google Workspace. Mail, files, Teams, sharing, retention and tenant configuration. Whether it is the identity source of truth is an Identity question, not this one.', 60),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'applications', 'Business Applications',
   'Line of business software. Supportability, vendor arrangements, integration, data ownership and who to call.', 70),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'security', 'Security',
   'Enforcement and defence. MFA for all users, Conditional Access, security defaults, threat protection, email security, awareness training and incident response.', 80),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'backup', 'Backup and Disaster Recovery',
   'Backup coverage, retention, immutability, RPO and RTO targets, and whether a restore has actually been tested rather than assumed.', 90),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'monitoring', 'Monitoring and Operations',
   'What is watched, what alerts, and what happens when it does. If it is not monitored, it is not supported.', 100),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'voice', 'Voice and Unified Communications',
   'Telephony, call flows, numbers, handsets and the resilience of the voice path.', 110),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'hardware', 'Devices and Hardware Lifecycle',
   'What happens before a device arrives and after it leaves: procurement standards, warranty and lease arrangements, spares and stock, asset register accuracy, and secure disposal with data destruction. The condition of a device in service belongs to the domain that manages it.', 120),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'print', 'Print Management',
   'Printers, queues, drivers, scanning destinations and consumables. Often not applicable, which is a rating of its own and not the same as unassessed.', 130),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'ai', 'AI and Automation',
   'Copilot and other AI tooling, what it is allowed to reach, and the automation that removes repeat work.', 140);
