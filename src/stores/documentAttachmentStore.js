// Files attached to a document. The only place with SQL for them.
//
// The bytes come back only from findBytes, and nothing else in here
// selects the column, because a list of twelve attachments that
// carries twelve attachments is how a document page takes four
// seconds to open.

import { query } from '../db.js';

const META = `
  a.id, a.tenant_id, a.document_id, a.filename, a.content_type, a.size,
  a.note, a.uploaded_by, a.created_at
`;

// Who put it there, so the list can say so. A left join because a
// person can be removed and the file they attached stays: the
// uploader column is nullable and "nobody recorded" is a different
// fact from "uploaded by somebody deleted".
const WITH_NAME = `${META}, u.name AS uploaded_by_name`;

function _row(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    documentId: row.document_id,
    filename: row.filename,
    contentType: row.content_type,
    size: row.size,
    note: row.note,
    uploadedBy: row.uploaded_by,
    uploadedByName: row.uploaded_by_name ?? null,
    createdAt: row.created_at,
  };
}

export async function add(tenantId, { documentId, filename, contentType, bytes, note, userId }) {
  const { rows } = await query(
    `WITH inserted AS (
       INSERT INTO document_attachments
         (tenant_id, document_id, filename, content_type, bytes, size, note, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *
     )
     SELECT ${WITH_NAME}
       FROM inserted a
       LEFT JOIN users u ON u.id = a.uploaded_by`,
    [tenantId, documentId, filename, contentType, bytes, bytes.length, note ?? null, userId ?? null],
  );
  return _row(rows[0]);
}

// The bytes, with the document id so the caller can check who is
// allowed to see them. Deliberately returns both or neither: a file
// handed over without the document it belongs to cannot be checked.
export async function findBytes(tenantId, id) {
  const { rows } = await query(
    `SELECT a.id, a.document_id, a.content_type, a.filename, a.size, a.bytes
       FROM document_attachments a
      WHERE a.tenant_id = $1 AND a.id = $2 AND a.deleted_at IS NULL`,
    [tenantId, id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    contentType: row.content_type,
    filename: row.filename,
    size: row.size,
    bytes: row.bytes,
  };
}

export async function listForDocument(tenantId, documentId) {
  const { rows } = await query(
    `SELECT ${WITH_NAME}
       FROM document_attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.tenant_id = $1 AND a.document_id = $2 AND a.deleted_at IS NULL
      ORDER BY a.created_at`,
    [tenantId, documentId],
  );
  return rows.map(_row);
}

// How much this document is carrying, so a person can see it before
// the database tells them in a less friendly way.
export async function totalForDocument(tenantId, documentId) {
  const { rows } = await query(
    `SELECT COALESCE(SUM(size), 0)::bigint AS total, COUNT(*)::int AS count
       FROM document_attachments
      WHERE tenant_id = $1 AND document_id = $2 AND deleted_at IS NULL`,
    [tenantId, documentId],
  );
  return { total: Number(rows[0]?.total ?? 0), count: rows[0]?.count ?? 0 };
}

// Not a hard delete, like everything else here. Nothing in this
// platform vanishes without trace, and a file taken off a document is
// exactly the thing somebody asks about a month later.
export async function softDelete(tenantId, id) {
  const { rows } = await query(
    `UPDATE document_attachments SET deleted_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id, document_id, filename`,
    [tenantId, id],
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, documentId: row.document_id, filename: row.filename };
}
