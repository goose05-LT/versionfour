-- Files hanging off a document.
--
-- Glyn, 07/12/2026, choosing between a named allow list and PDF only:
-- "Named allow list."
--
-- --- what this changes about migration 043 -----------------------------
--
-- 043 said, deliberately: "Pictures, not attachments. A documentation
-- platform that accepts any file is a file share, and a file share is
-- a different product with different rules about what may be in it."
--
-- That line was right and it has moved rather than gone. The rules
-- about what may be in it are written down, in src/domain/attachments.js
-- and repeated here as a constraint: a dozen named formats, the
-- extension deciding which, and the bytes having to agree with it.
-- What is still refused is everything a file share would take without
-- asking. SVG and HTML above all, because both run script and would
-- run it on our origin, holding a session that can read every client
-- in the platform.
--
-- --- why the bytes are in Postgres again -------------------------------
--
-- The same reason as 043, which has not weakened: the read has to be
-- entitlement checked. An attachment on a client's runbook is that
-- client's documentation, and a URL that serves it to anybody holding
-- the link is the same leak as a client page with no check on it. The
-- bytes come back through this application either way, and once that
-- is true Blob buys a second place for the data to be, a connection
-- string to rotate, and a restore that is only half a restore.
--
-- The cost is database size and it is worth saying out loud. 25 MB
-- each, enforced in the route and again here. The production server
-- is 32 GB with auto-grow disabled and was 13% full the day this was
-- written, so there is room for about eleven hundred attachments at
-- the full size and realistically many times that. Auto-grow being
-- off means a full disk stops the database rather than raising the
-- bill, which is a thing to turn on before this gets busy.
--
-- An image pasted into the prose is still document_images. The two are
-- different jobs: one is a sentence in the text, the other is a file
-- somebody downloads. Sharing a table would have meant a column saying
-- which, and a column saying which is two tables wearing one name.

CREATE TABLE document_attachments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  -- The document it belongs to, which is what access is checked
  -- against, through that document's client.
  document_id  uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,

  -- What the person called it. It is the download name and the only
  -- description the file has, so it is theirs, cleaned rather than
  -- replaced.
  filename     text NOT NULL,
  -- Decided by the server from the extension, never taken from the
  -- content-type the uploader claimed.
  content_type text NOT NULL,
  bytes        bytea NOT NULL,
  size         integer NOT NULL,
  -- Why this file is on this document, in the uploader's words.
  -- Optional, because making it compulsory produces "diagram" sixty
  -- times, which is worse than nothing.
  note         text,

  uploaded_by  uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,

  -- The allow list, repeated from src/domain/attachments.js. Two
  -- copies, deliberately: the domain module gives a person a sentence
  -- about why their file was refused, and this makes it true of the
  -- data whatever calls the database. Adding a format changes both.
  CONSTRAINT document_attachments_type CHECK (content_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-visio.drawing',
    'text/csv',
    'text/plain',
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp'
  )),
  CONSTRAINT document_attachments_size
    CHECK (size > 0 AND size <= 26214400),
  CONSTRAINT document_attachments_named
    CHECK (length(btrim(filename)) > 0)
);

CREATE INDEX document_attachments_document
  ON document_attachments (tenant_id, document_id)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE document_attachments IS
  'Files attached to a document. The bytes live here rather than in Blob storage because the read is entitlement checked against the document''s client and has to go through the application anyway, and because one database means one restore. 25 MB each, and only the formats named in the check constraint, which src/domain/attachments.js repeats with the reasoning.';
