// Images pasted into a document. The only place with SQL for them.
//
// The bytes come back only from findBytes, and nothing else in here
// selects the column, because a list of twelve screenshots that
// carries twelve screenshots is how a list screen takes four seconds.

import { query } from '../db.js';

const META = `
  id, tenant_id, document_id, filename, content_type, size,
  uploaded_by, created_at
`;

export async function add(tenantId, { documentId, filename, contentType, bytes, userId }) {
  const { rows } = await query(
    `INSERT INTO document_images
       (tenant_id, document_id, filename, content_type, bytes, size, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${META}`,
    [tenantId, documentId, filename, contentType, bytes, bytes.length, userId ?? null],
  );
  return rows[0];
}

// The bytes, with the document id so the caller can check who is
// allowed to see them. Deliberately returns both or neither: an image
// handed over without the document it belongs to cannot be checked.
export async function findBytes(tenantId, id) {
  const { rows } = await query(
    `SELECT id, document_id, content_type, filename, size, bytes
       FROM document_images
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

export async function listForDocument(tenantId, documentId) {
  const { rows } = await query(
    `SELECT ${META} FROM document_images
      WHERE tenant_id = $1 AND document_id = $2 AND deleted_at IS NULL
      ORDER BY created_at`,
    [tenantId, documentId],
  );
  return rows;
}

// Not a hard delete, like everything else here. An image removed from
// the text of a document is not necessarily an image somebody meant
// to destroy.
export async function softDelete(tenantId, id) {
  const { rows } = await query(
    `UPDATE document_images SET deleted_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}
