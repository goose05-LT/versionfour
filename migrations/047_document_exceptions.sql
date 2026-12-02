-- A client that does a universal thing differently can say so.
--
-- Glyn, 02/12/2026, with a client's documents open: "There should only
-- be a link to universal document or a universal document. Any
-- exceptions should be flagged differently."
--
-- Universal documents already appear on every client in a group of
-- their own, as links to the one document, counted in nobody's
-- coverage. What there was no way to say is that one client does not
-- do it that way. The universal guide sat on their page looking like
-- it applied, somebody followed it at 2am, and it was wrong. That is
-- the one failure this product exists to prevent.
--
-- So a client's own document can name the universal one it stands in
-- for.
--
-- One nullable column rather than a row in subject_links. A link is a
-- loose "this is related to that", and the table is deliberately
-- permissive about what points at what. This is a statement with
-- consequences on two screens and a uniqueness rule behind it, and it
-- is a property of the document rather than a relationship beside it.

ALTER TABLE documents
  ADD COLUMN instead_of_id uuid REFERENCES documents (id);

-- Both directions are read, and the second one is the point. From the
-- client: which universal documents are spoken for here. From the
-- universal document: who does it differently, so that nobody edits
-- "how we do backups" without being told it is not how four of them
-- do backups.
CREATE INDEX documents_instead_of_idx
  ON documents (instead_of_id)
  WHERE deleted_at IS NULL;

-- One exception per client per universal document. Two documents at
-- one client both claiming to be the local answer is a question with
-- two answers, which is worse than a question with none.
CREATE UNIQUE INDEX documents_one_exception_per_universal
  ON documents (tenant_id, client_id, instead_of_id)
  WHERE instead_of_id IS NOT NULL AND deleted_at IS NULL;

-- A universal document cannot be an exception to another one. The
-- whole idea is "this client, instead of everywhere", so the thing
-- making the exception has to belong to a client.
--
-- That the target is universal cannot be said here without a subquery,
-- so it is checked where the document is written. Said out loud
-- because a rule enforced in one place and not the other is a rule
-- somebody will assume is in the other place.
ALTER TABLE documents
  ADD CONSTRAINT documents_exception_belongs_to_a_client CHECK (
    instead_of_id IS NULL OR scope = 'client'
  );
