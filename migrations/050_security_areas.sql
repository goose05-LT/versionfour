-- The Security section, broken into the questions people actually ask.
--
-- Glyn, 07/12/2026: "Security tab, breaking those out into sub headings
-- under the Security section. Email Security, Device Security, Network
-- Security and whatever you think. Then, ability to add other items, but
-- remember linking from plans, the systems, and evidence collection from
-- mappings and integrations or have standalone."
--
-- Until now the section was one flat table of whichever plan features sat
-- in the plan group mapped to the Security domain. Eighteen rows, no
-- order, and no way to record anything that was not already a plan
-- feature. "Is their network segmented" had nowhere to live, because
-- nobody sells network segmentation as a line item.
--
-- Three tables, and the split between them is the point:
--
--   security_areas      the sub-headings. Lindentech's, not a client's.
--   security_items      one thing worth knowing, filed under an area.
--                       Either it IS a plan feature, and entitlement comes
--                       from the plan, or it stands alone.
--   security_evidence   what is true for ONE client, said by a person.
--
-- Areas and items are the tenant's shape and are the same on every client,
-- the way plan features and standards already are. Evidence is per client,
-- because it is the only part that is about them.
--
-- Why items rather than a column on plan_features: an item that is not a
-- plan feature has to sit in the same list as one that is, in the same
-- order, under the same heading. A column could file the features and
-- would still leave the standalone ones homeless.

CREATE TABLE security_areas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  -- Stable across renames, so seeding and later migrations have something
  -- to hold onto when somebody calls Devices "Endpoints" instead.
  key         text NOT NULL,
  name        text NOT NULL,
  -- The question this heading answers, in a sentence. Drawn under the
  -- heading, so a technician knows what belongs here before adding to it.
  blurb       text,

  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX security_areas_key
  ON security_areas (tenant_id, lower(key))
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX security_areas_name
  ON security_areas (tenant_id, lower(name))
  WHERE deleted_at IS NULL;

CREATE TABLE security_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  area_id     uuid NOT NULL REFERENCES security_areas (id),

  -- The plan feature this is, where it is one. Null means it stands alone:
  -- something worth knowing that nobody sells as a line item, which is
  -- most of what belongs under Network.
  feature_id  uuid REFERENCES plan_features (id),

  -- Only read when feature_id is null. A feature's own name wins, so
  -- renaming it on the Plans screen renames it here and the two screens
  -- cannot drift into calling one thing two names.
  name        text,
  detail      text,

  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  -- One or the other, and never neither: a row that is not a feature and
  -- has no name of its own is a row nothing can draw.
  CONSTRAINT security_items_named CHECK (
    feature_id IS NOT NULL OR (name IS NOT NULL AND length(btrim(name)) > 0)
  )
);

-- A plan feature belongs under exactly one heading. Two would mean the
-- counts above the section add up to more than the list below it.
CREATE UNIQUE INDEX security_items_one_per_feature
  ON security_items (tenant_id, feature_id)
  WHERE deleted_at IS NULL AND feature_id IS NOT NULL;

CREATE INDEX security_items_area
  ON security_items (tenant_id, area_id)
  WHERE deleted_at IS NULL;

CREATE TABLE security_evidence (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  item_id     uuid NOT NULL REFERENCES security_items (id),

  state       text NOT NULL,
  -- What was actually looked at. Free text on purpose: the useful version
  -- of this is a sentence, not a tick.
  note        text,

  -- The day it was true, not the day somebody typed it in. Those are the
  -- same day when the work is done properly and months apart when it is
  -- not, and the difference is the whole value of the field.
  checked_on  date NOT NULL,
  checked_by  uuid REFERENCES users (id),
  -- When somebody should look again. Null is allowed and is drawn as
  -- "no date", because a review nobody scheduled is not a review that
  -- happened.
  review_due  date,

  -- The proof, where it is written down in here.
  document_id uuid REFERENCES documents (id),

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,

  -- Not applicable is an answer and is kept apart from "no", because
  -- "they have no servers to patch" and "their servers are unpatched"
  -- must never render the same.
  CONSTRAINT security_evidence_state CHECK (
    state IN ('in_place', 'partial', 'not_in_place', 'not_applicable')
  )
);

-- One standing answer per client per item. Replaced when it is looked at
-- again rather than appended to: a history of assessments is worth having
-- and is a bigger thing than this, and half of one would be worse than
-- none.
CREATE UNIQUE INDEX security_evidence_one
  ON security_evidence (tenant_id, client_id, item_id)
  WHERE deleted_at IS NULL;

CREATE INDEX security_evidence_client
  ON security_evidence (tenant_id, client_id)
  WHERE deleted_at IS NULL;

-- --- the seven headings, for every tenant that exists ----------------------

INSERT INTO security_areas (tenant_id, key, name, blurb, position)
SELECT t.id, a.key, a.name, a.blurb, a.position
  FROM tenants t
  CROSS JOIN (VALUES
    ('identity',   'Identity and Access',
     'Who can sign in, how they prove it, and what an administrator can do.', 10),
    ('email',      'Email and Collaboration',
     'Mail, the tenant it runs in, and whether somebody can send as them.', 20),
    ('devices',    'Devices and Endpoints',
     'What is running on the machines, and what it is allowed to run.', 30),
    ('network',    'Network',
     'The edge, what crosses it, and how the inside is divided up.', 40),
    ('data',       'Data and Backup',
     'Where the data is, who can reach it, and whether it comes back.', 50),
    ('people',     'People and Awareness',
     'What the people who work there have been taught and tested on.', 60),
    ('governance', 'Governance and Assurance',
     'How we know any of the above is true, and what happens when it is not.', 70)
  ) AS a (key, name, blurb, position);

-- --- the plan features that already exist, filed under them ----------------
--
-- Matched on name within the tenant, because the key carries a random
-- suffix generated per tenant and is not the same string twice. A feature
-- whose name has been changed since migration 012 simply does not match,
-- and lands nowhere: the screen lists those separately as not yet filed,
-- which is the honest outcome and a two-click fix.

INSERT INTO security_items (tenant_id, area_id, feature_id, position)
SELECT f.tenant_id, a.id, f.id, m.position
  FROM plan_features f
  JOIN (VALUES
    ('Password Management',                  'identity',   10),
    ('Multi-Factor Authentication (MFA)',    'identity',   20),
    ('Identity & Access Security',           'identity',   30),
    ('Advanced Access Controls',             'identity',   40),
    ('Privileged Access Management',         'identity',   50),
    ('Identity Threat Detection & Response', 'identity',   60),

    ('Email Security',                       'email',      10),
    ('Domain Authentication (DMARC)',        'email',      20),
    ('Microsoft 365 Security Management',    'email',      30),

    ('Endpoint Protection',                  'devices',    10),
    ('Application Control',                  'devices',    20),
    ('24/7 Threat Detection & Response',     'devices',    30),

    ('Backup Monitoring',                    'data',       10),

    ('Security Awareness Training',          'people',     10),

    ('Vulnerability Management',             'governance', 10),
    ('Security Compliance Management',       'governance', 20),
    ('Cyber Risk Management',                'governance', 30),
    ('Security Incident Readiness',          'governance', 40),
    ('Security Baseline Assessment',         'governance', 50)
  ) AS m (name, area_key, position) ON m.name = f.name
  JOIN security_areas a
    ON a.tenant_id = f.tenant_id AND a.key = m.area_key
 WHERE f.deleted_at IS NULL;
