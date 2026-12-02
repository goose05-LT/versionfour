// The review log: who read a document, when, and what they said about it.
// The only place with SQL for document_reviews.
//
// There is no update and no delete here, and that is the point. A review
// log somebody can edit answers a different question from the one it is
// asked. Correcting a review means reviewing again, which leaves both rows.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  r.id, r.tenant_id, r.document_id, r.outcome, r.reason, r.note,
  r.document_version, r.reviewed_by, r.reviewed_at
`;

const JOINED = 'u.name AS reviewed_by_name, u.email AS reviewed_by_email';
const JOINS = 'LEFT JOIN users u ON u.id = r.reviewed_by';

export async function record(tenantId, {
  documentId, outcome, reason = null, note = null,
  documentVersion = null, reviewedBy = null,
}) {
  const { rows } = await query(
    `INSERT INTO document_reviews
       (tenant_id, document_id, outcome, reason, note, document_version, reviewed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [tenantId, documentId, outcome, reason, note, documentVersion, reviewedBy],
  );
  return findById(tenantId, rows[0].id);
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${COLUMNS}, ${JOINED}
       FROM document_reviews r
       ${JOINS}
      WHERE r.tenant_id = $1 AND r.id = $2`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function listFor(tenantId, documentId, { limit = 50 } = {}) {
  const { rows } = await query(
    `SELECT ${COLUMNS}, ${JOINED}
       FROM document_reviews r
       ${JOINS}
      WHERE r.tenant_id = $1 AND r.document_id = $2
      ORDER BY r.reviewed_at DESC
      LIMIT $3`,
    [tenantId, documentId, Math.min(Number(limit) || 50, 200)],
  );
  return rows.map(camelKeys);
}

export async function latestFor(tenantId, documentId) {
  const rows = await listFor(tenantId, documentId, { limit: 1 });
  return rows[0] ?? null;
}

// The newest review for each of a list of documents, so a list screen can
// say which ones have never been read without one query per row.
export async function latestForMany(tenantId, documentIds = []) {
  const ids = [...new Set(documentIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await query(
    `SELECT DISTINCT ON (r.document_id) ${COLUMNS}, ${JOINED}
       FROM document_reviews r
       ${JOINS}
      WHERE r.tenant_id = $1 AND r.document_id = ANY($2::uuid[])
      ORDER BY r.document_id, r.reviewed_at DESC`,
    [tenantId, ids],
  );
  return new Map(rows.map((row) => [row.document_id, camelKeys(row)]));
}

export async function countFor(tenantId, documentId) {
  const { rows } = await query(
    'SELECT count(*)::integer AS n FROM document_reviews WHERE tenant_id = $1 AND document_id = $2',
    [tenantId, documentId],
  );
  return rows[0].n;
}
