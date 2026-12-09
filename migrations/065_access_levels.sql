-- Access levels made of permissions, instead of one flag called admin.
--
-- Glyn, 09/12/2026: "I think we will have other roles that determine
-- permissions around what they can add, edit or view or delete in this
-- platform."
--
-- A permission is `area:verb`. The areas and verbs live in
-- src/domain/permissions.js, which is the catalogue a test holds the
-- routes to; this migration only has to create the two levels that
-- already exist in all but name, and give the second one exactly what it
-- could already do.
--
-- The key is the join to Entra. An enterprise app role's `value` is
-- matched against it, so these keys are an interface and not just a label.
--
-- No foreign key from users.access_level to here on purpose. Nothing in
-- this schema is hard deleted, so the unique index on a level's key is
-- partial, and a partial index cannot back a foreign key. A level that
-- somebody holds is refused deletion in the store instead, the same way a
-- role or a team already is.

CREATE TABLE access_levels (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),

  key         text NOT NULL,
  name        text NOT NULL,
  description text,

  -- Administrator and Member cannot be deleted or renamed out of
  -- existence: one of them is the only way back in if a level is
  -- misconfigured, and the other is what every account falls back to.
  built_in    boolean NOT NULL DEFAULT false,
  position    integer NOT NULL DEFAULT 0,

  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX access_levels_key
  ON access_levels (tenant_id, key)
  WHERE deleted_at IS NULL;

-- One row per permission a level holds. A table rather than an array
-- because a level and its permissions are written as one decision in a
-- transaction, the same arrangement user_client_access already uses, and
-- because "which levels can delete a client" is a question somebody will
-- ask the day after a mistake.
CREATE TABLE access_level_permissions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  level_id    uuid NOT NULL REFERENCES access_levels (id),
  permission  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX access_level_permissions_one
  ON access_level_permissions (level_id, permission);

CREATE INDEX access_level_permissions_level
  ON access_level_permissions (level_id);

-- users.access_level stopped being a two value enum the moment levels
-- became rows an administrator can add to.
ALTER TABLE users DROP CONSTRAINT users_access_level_check;

INSERT INTO access_levels (tenant_id, key, name, description, built_in, position)
SELECT t.id, 'admin', 'Administrator',
       'Everything, including anything added later. Holds its permissions in code '
       || 'rather than as rows, so a new area is never missing from it.',
       true, 0
  FROM tenants t;

INSERT INTO access_levels (tenant_id, key, name, description, built_in, position)
SELECT t.id, 'member', 'Member',
       'What a Member could do before access levels existed: read the '
       || 'documentation, and write most of it.',
       true, 1
  FROM tenants t;

-- Exactly the routes that did not say requireAdmin on 09/12/2026. Nobody's
-- access moves when this is applied, and that is the point: the model
-- changes, the answers do not. The same list is MEMBER_SEED in
-- src/domain/permissions.js and a test compares the two.
INSERT INTO access_level_permissions (tenant_id, level_id, permission)
SELECT l.tenant_id, l.id, p.permission
  FROM access_levels l
  CROSS JOIN (VALUES
    ('clients:view'),
    ('clients:edit'),
    ('sites:view'),
    ('sites:add'),
    ('sites:edit'),
    ('sites:delete'),
    ('contacts:view'),
    ('contacts:add'),
    ('contacts:edit'),
    ('contacts:delete'),
    ('assets:view'),
    ('assets:add'),
    ('assets:edit'),
    ('assets:delete'),
    ('networks:view'),
    ('networks:add'),
    ('networks:edit'),
    ('networks:delete'),
    ('documents:view'),
    ('documents:add'),
    ('documents:edit'),
    ('documents:delete'),
    ('security:view'),
    ('security:add'),
    ('processes:view'),
    ('processes:add'),
    ('processes:edit'),
    ('standards:view'),
    ('assessments:view'),
    ('assessments:add'),
    ('assessments:edit'),
    ('assessments:delete'),
    ('plans:view'),
    ('clientplans:view'),
    ('clientplans:add'),
    ('clientplans:edit'),
    ('clientplans:delete'),
    ('onboarding:view'),
    ('onboarding:add'),
    ('onboarding:edit'),
    ('responsibilities:view'),
    ('responsibilities:add'),
    ('responsibilities:delete'),
    ('links:view')
  ) AS p (permission)
 WHERE l.key = 'member';
