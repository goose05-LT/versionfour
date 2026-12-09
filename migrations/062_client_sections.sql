-- Sections on the client page stop being a constant in the browser.
--
-- Glyn, 08/12/2026: "We should also be able to add new item in admin add
-- to a section and add the fields we want, link to things etc."
--
-- The asset types were already the tenant's own: an administrator makes
-- one, names it, and gives it the fields it needs. What they could not do
-- was say where it appears. The client menu's Infrastructure and
-- Applications lists were written into public/app.js, so a type somebody
-- added landed in Assets behind a chip and nowhere else. The comment
-- beside that list claimed the sections followed the type list so another
-- company would get its own. They did not. This makes that true.
--
-- A table rather than a column on asset_types, because a section holds
-- SEVERAL types. Voice is voice_information, ip_phone and sim_card; and
-- Domains is domain and website. With a name repeated on each type there
-- is no answer to which spelling wins when two of them disagree, and
-- renaming a section would mean editing every type in it.
--
-- The key is kept and seeded with the keys already in use, because it is
-- what the address bar carries. Somebody has #/clients/<id>/domains
-- bookmarked and a slug generated from the name would quietly break it.

CREATE TABLE client_sections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  -- What the address bar carries. Stable: renaming the section must not
  -- change anybody's link.
  key         text NOT NULL,
  -- What the rail says.
  name        text NOT NULL,
  -- Which heading it sits under. Constrained to the two that host
  -- sections of this kind today. A NEW heading is a larger decision than
  -- a new section: it changes the shape of the page for every client, so
  -- it is one more value here and a line of review, rather than whatever
  -- somebody typed into a box at the time.
  group_name  text NOT NULL,
  sort        integer NOT NULL DEFAULT 100,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT client_sections_group_check
    CHECK (group_name IN ('Infrastructure', 'Applications'))
);

CREATE UNIQUE INDEX client_sections_key
  ON client_sections (tenant_id, key) WHERE deleted_at IS NULL;

CREATE INDEX client_sections_tenant
  ON client_sections (tenant_id, group_name, sort) WHERE deleted_at IS NULL;

-- A type belongs to at most one section. Null is a real answer and the
-- default: the type is still in Assets, it just has no section of its
-- own, which is where every type was until today.
ALTER TABLE asset_types
  ADD COLUMN section_id uuid REFERENCES client_sections (id);

-- --- the sections that already existed --------------------------------------
--
-- Seeded for every tenant with the keys, names and order the browser
-- used, so nothing on screen moves and no link breaks. Rack diagrams is
-- not here: it is a placeholder for a screen that does not exist yet and
-- has no types behind it.
INSERT INTO client_sections (tenant_id, key, name, group_name, sort)
SELECT t.id, s.key, s.name, s.group_name, s.sort
  FROM tenants t
  CROSS JOIN (VALUES
    ('domains',      'Domains',              'Infrastructure', 10),
    ('certificates', 'Certificates',         'Infrastructure', 20),
    ('internet',     'Internet',             'Infrastructure', 30),
    ('vpn',          'VPN',                  'Infrastructure', 40),
    ('voice',        'Voice',                'Infrastructure', 50),
    ('backups',      'Backups',              'Infrastructure', 60),
    ('client_apps',  'Client applications',  'Applications',   10),
    ('saas_apps',    'SaaS applications',    'Applications',   20)
  ) AS s (key, name, group_name, sort)
ON CONFLICT DO NOTHING;

-- And the types that were listed under each of them, by key, so a tenant
-- who renamed a type still has it filed in the right place.
UPDATE asset_types a
   SET section_id = s.id, updated_at = now()
  FROM client_sections s, (VALUES
    ('domain',              'domains'),
    ('website',             'domains'),
    ('ssl_certificate',     'certificates'),
    ('internet_isp',        'internet'),
    ('vpn',                 'vpn'),
    ('voice_information',   'voice'),
    ('ip_phone',            'voice'),
    ('sim_card',            'voice'),
    ('backup_information',  'backups'),
    ('client_application',  'client_apps'),
    ('saas_product',        'saas_apps')
  ) AS m (type_key, section_key)
 WHERE a.tenant_id = s.tenant_id
   AND s.key = m.section_key
   AND s.deleted_at IS NULL
   AND a.key = m.type_key
   AND a.deleted_at IS NULL;
