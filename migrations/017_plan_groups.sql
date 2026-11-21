-- Phase 5. Plan groups: current plans, legacy plans, and both together.
--
-- Archiving was the wrong tool for this. Lindentech's legacy MSP plans are
-- still in use and clients are being moved off them one at a time, so they
-- are not retired and hiding them is exactly wrong. They need their own
-- matrix standing beside the current one, not instead of it.
--
-- MSP Premium is the example: it carries a lot, and it carries no security.
-- Being able to put it next to MSP Complete and see what moving a client
-- would add is the whole point of a matrix.
--
-- So a plan belongs to a group, and the grid shows one group at a time or
-- all of them together. Archiving stays for a plan nobody is on any more,
-- which is a different fact from a plan Lindentech no longer sells.

CREATE TABLE plan_groups (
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

CREATE UNIQUE INDEX plan_groups_key
  ON plan_groups (tenant_id, key)
  WHERE deleted_at IS NULL;

-- Null is a real answer: a plan nobody has filed yet shows under Ungrouped
-- rather than being quietly dropped into the first group.
ALTER TABLE plans
  ADD COLUMN plan_group_id uuid REFERENCES plan_groups (id);

CREATE INDEX plans_group_idx
  ON plans (plan_group_id, position)
  WHERE deleted_at IS NULL;

-- The two Glyn named. Editable, and more can be added.
INSERT INTO plan_groups (tenant_id, key, name, description, position) VALUES
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'current', 'Current plans',
   'What Lindentech sells today.', 10),
  ('6d6f1d42-0001-4000-8000-00000000f4f4', 'legacy', 'Legacy plans',
   'Still in use, with clients being moved off them. Not retired: a legacy plan needs its own matrix so what a move would change is visible.', 20);
