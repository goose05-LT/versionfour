-- A fifteenth kind of system: print.
--
-- Migration 052 wrote fourteen types from the systems Lindentech actually
-- ran that day, and none of them was printing, because nothing in the list
-- printed.
--
-- Glyn, 07/12/2026: "printer management, our standard is if they have an on
-- prem server then the server will hold that role, else if cloud, we use
-- PrinterLogic as a system. Not covered under agreement it is an add on."
--
-- So PrinterLogic is a system, and filing it under 'other' would have been
-- wrong in a visible way: Print Management is one of the fourteen
-- technology domains, so the product already says printing is its own
-- subject. A system type of "Something else" beside a domain of its own is
-- the kind of small inconsistency that teaches people the types are
-- approximate.

ALTER TABLE systems DROP CONSTRAINT systems_category_check;

ALTER TABLE systems ADD CONSTRAINT systems_category_check CHECK (
  category IS NULL OR category IN (
    'psa', 'rmm', 'identity', 'endpoint', 'security', 'network',
    'backup', 'collaboration', 'comms', 'print', 'finance', 'sales',
    'documentation', 'automation', 'other'
  )
);
