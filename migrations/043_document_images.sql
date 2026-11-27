-- Images in documentation.
--
-- Glyn, 27/11/2026: "the process to add and paste images etc is
-- important."
--
-- It is. A screenshot of the firewall rule beats four paragraphs
-- describing it, and the thing somebody needs at 2am is usually a
-- picture of a screen they have never seen.
--
-- --- why the bytes are in Postgres --------------------------------------
--
-- Blob storage is the reflex answer and it is wrong here, for one
-- reason that decides it: **the read has to be checked**. An image on
-- a client's runbook is that client's documentation, and a URL that
-- serves it to anybody holding the link is the same leak as a client
-- page with no entitlement check. So the bytes are served by this
-- application either way, through a route that does the same check as
-- the document they hang off. Once that is true, Blob buys nothing but
-- a second place for the data to be, a connection string to rotate,
-- and a restore that is only half a restore.
--
-- Backups are the next thing on the list. One database, one restore,
-- everything back, including the pictures.
--
-- The cost is database size, and it is bounded: 5 MB each, enforced in
-- the route and again here, and screenshots are a couple of hundred
-- kilobytes. If this ever becomes the reason the database is slow to
-- restore, moving to Blob is one store module and the route above it
-- does not change.

CREATE TABLE document_images (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  -- The document it belongs to, which is what access is checked
  -- against, through that document's client.
  document_id  uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,

  -- What the person called it, for the alt text and the download name.
  filename     text NOT NULL,
  content_type text NOT NULL,
  bytes        bytea NOT NULL,
  size         integer NOT NULL,

  uploaded_by  uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,

  -- Pictures, not attachments. A documentation platform that accepts
  -- any file is a file share, and a file share is a different product
  -- with different rules about what may be in it.
  CONSTRAINT document_images_type
    CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  CONSTRAINT document_images_size
    CHECK (size > 0 AND size <= 5242880)
);

CREATE INDEX document_images_document
  ON document_images (tenant_id, document_id)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE document_images IS
  'Images pasted into a document. The bytes live here rather than in Blob storage because the read is entitlement checked against the document''s client and has to go through the application anyway, and because one database means one restore. 5 MB each, images only.';
