-- A link can point at a system in here, not only at its address.
--
-- Glyn, 02/12/2026, choosing between pointing at the system record and
-- copying its address: the record.
--
-- subject_links already has three columns for "a row in here":
-- process_template_id, standard_id and document_id. System was the odd
-- one out, offered as "a system, by address", because there was no
-- fourth. So a document's Related systems could only ever hold a URL
-- somebody typed, which goes stale the day the system's address
-- changes and cannot name a system that has no address at all.
--
-- Nullable, and the url column stays, because "a system, by address"
-- is still a legitimate thing to write for something that is not in
-- the systems list. Every row written before today has a url and no
-- system_id, and keeps working exactly as it did.

ALTER TABLE subject_links
  ADD COLUMN system_id uuid REFERENCES systems (id);

CREATE INDEX subject_links_system_idx
  ON subject_links (system_id)
  WHERE deleted_at IS NULL;

-- And the rule that says a link has to carry the thing it claims to
-- point at. It listed system with kb and url as address-only, so a
-- system link with a record and no address was refused by the database
-- after the domain had allowed it. Replaced rather than widened in
-- place, because that is the only way Postgres offers.
--
-- This is the constraint doing its job: the first system link written
-- through the new picker was rejected here, which is where a rule you
-- can only get wrong once belongs.

ALTER TABLE subject_links
  DROP CONSTRAINT subject_links_target_check;

ALTER TABLE subject_links
  ADD CONSTRAINT subject_links_target_check CHECK (
    (kind = 'process' AND process_template_id IS NOT NULL)
    OR (kind = 'standard' AND standard_id IS NOT NULL)
    OR (kind = 'document' AND (document_id IS NOT NULL OR url IS NOT NULL))
    OR (kind = 'system' AND (system_id IS NOT NULL OR url IS NOT NULL))
    OR (kind IN ('kb', 'url') AND url IS NOT NULL)
  );
