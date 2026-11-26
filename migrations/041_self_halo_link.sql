-- Our own company, joined to Halo on purpose.
--
-- Glyn, 26/11/2026: "can I link our company to Halo mapping?"
--
-- Migration 040 refused it outright: is_self required a null halo_id.
-- The reason was real, and it was about matching, not about linking.
-- The client import works on halo_id, so a self row that the matcher
-- could reach would eventually be renamed, claimed or archived by a
-- sync at 3am. A row we are in a list we are meant to be outside.
--
-- But Lindentech IS in Halo, as client 12, with sites, people and
-- assets, and the whole argument for our own company being a clients
-- row was that every client feature works on it the day it exists.
-- The import is a client feature.
--
-- So the halo_id is allowed, and the three things that made it
-- dangerous are dealt with where they actually live:
--
--   1. It is typed, never matched. An administrator picks the Halo
--      client on screen. Nothing infers it from the name.
--   2. clientStore.listForImport still ends AND NOT is_self, so the
--      client import plan cannot see us: we are never in create,
--      update, missing or blocked. A separate list, listForPull, is
--      the one contacts, sites and assets sweep, and that one
--      includes us once we are linked.
--   3. applyImportPlan's writes now carry AND NOT is_self as well, so
--      even a plan built wrongly cannot rename or restate us.
--
-- What stays refused is source = 'halo'. The row did not come from
-- Halo and never will: we made it, we name it, and the link only ever
-- brings in what hangs off it.

ALTER TABLE clients DROP CONSTRAINT clients_self_is_not_imported;

ALTER TABLE clients ADD CONSTRAINT clients_self_is_not_imported
  CHECK (NOT is_self OR source IS DISTINCT FROM 'halo');

COMMENT ON CONSTRAINT clients_self_is_not_imported ON clients IS
  'Our own company may be linked to a Halo client so its sites, people and assets can be pulled, but it is never an imported row. The name, status and top level are ours; see migration 041.';
