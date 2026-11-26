-- Somewhere to document ourselves.
--
-- Glyn, 26/11/2026: "I want to make our company not a client. When
-- you first sign up your company becomes its own area. It might have
-- the same layout, but might have systems as its own section and how
-- we support ourselves."
--
-- Lindentech is already not a client: there is no clients row for it,
-- and there never was. So the ask is for the opposite, somewhere to
-- PUT it, and today there is nowhere. Documents, processes, assets,
-- networks and contacts all hang off client_id, and documents.client_id
-- is NOT NULL on purpose, because that column is what access is
-- checked against.
--
-- So: a clients row flagged as self. Every client-page feature then
-- works on it the day it exists, rather than being the same screens
-- written twice, which is how two screens drift apart.
--
-- See docs/MULTI_TENANT.md.

ALTER TABLE clients ADD COLUMN is_self boolean NOT NULL DEFAULT false;

-- One per tenant. A second self row would be two answers to "who are
-- we", and the screens would pick whichever the planner returned
-- first.
CREATE UNIQUE INDEX clients_one_self
  ON clients (tenant_id)
  WHERE is_self AND deleted_at IS NULL;

-- It must never arrive from Halo, and it must never be matched to a
-- Halo client. The import works on halo_id, so a self row with one
-- would eventually be claimed, renamed or archived by a sync at 3am.
ALTER TABLE clients ADD CONSTRAINT clients_self_is_not_imported
  CHECK (NOT is_self OR (halo_id IS NULL AND source IS DISTINCT FROM 'halo'));

COMMENT ON COLUMN clients.is_self IS
  'The tenant''s own company. It is a clients row so that documents, processes and assets work on it, and it is excluded from every client list, count, picker and import. A self row showing up in a client list is us in a list we are meant to be outside, which is why there is a test rather than a convention.';
