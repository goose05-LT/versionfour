-- Documents become knowledge documents.
--
-- Glyn, 26/11/2026: "I need documentation broken into technology
-- domains. Documents should have tags. The why in documentation doesnt
-- make sense, only in standards and process. So, should have overview,
-- pre requisites, then the how to do or steps section. Maybe internal
-- notes. Tags and review date and author and version. I like the idea
-- of enforcing a naming convention. How do people find universal how to
-- guides versus specific to that customer? That is the key piece."
--
-- Most of what he asked for is already here and was never surfaced:
-- domain_id since migration 022, review_due, created_by, version,
-- document_versions with a restore endpoint, and subject_links carrying
-- documents since 026. What is genuinely missing is two columns.
--
-- --- tags -------------------------------------------------------------
--
-- An array rather than a table. Tags are free text that a person types,
-- they have no attributes of their own, nothing else joins to them, and
-- the only question ever asked is "which documents carry this one".
-- A join table would be three files and a migration to answer that.
--
-- --- scope, and the key piece ------------------------------------------
--
-- "How do people find universal how to guides versus specific to that
-- customer?"
--
-- A document is either about one client, or it is how we do a thing
-- everywhere. Those are different facts and the screens have to keep
-- them apart: a universal guide listed as this client's documentation
-- is a claim that somebody wrote it for them, and a client's own
-- runbook offered as universal is worse.
--
-- Universal documents are still owned by a clients row, our own
-- company, so "every document belongs to exactly one client and that is
-- what access is checked against" stays true. What changes is that they
-- are read by anybody signed in, shown on every client's documentation
-- in a group of their own, and counted in nobody's coverage: a client
-- with 38 universal guides and nothing written about them has nothing
-- written about them, and the screen must say so.

ALTER TABLE documents ADD COLUMN tags text[] NOT NULL DEFAULT '{}';

ALTER TABLE documents ADD COLUMN scope text NOT NULL DEFAULT 'client';

ALTER TABLE documents ADD CONSTRAINT documents_scope_check
  CHECK (scope IN ('client', 'universal'));

-- Which client a universal document hangs off is an implementation
-- detail of the access rule, not something a screen should filter on.
-- This is the index that makes "every universal document" cheap.
CREATE INDEX documents_universal ON documents (tenant_id)
  WHERE deleted_at IS NULL AND scope = 'universal';

CREATE INDEX documents_tags ON documents USING gin (tags)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN documents.scope IS
  'client: written about this client. universal: how we do a thing everywhere, owned by the tenant''s own company row, readable by anybody signed in, shown on every client in a group of its own, and counted in no client''s coverage.';

COMMENT ON COLUMN documents.tags IS
  'Free text, lowercased, deduplicated. What the document is about, alongside domain_id. The kind says what shape of document it is; these say what it concerns.';

-- The version history keeps them too, or restoring a document would
-- quietly drop its tags and could move it between scopes.
ALTER TABLE document_versions ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE document_versions ADD COLUMN scope text NOT NULL DEFAULT 'client';
