// subject_links: where the how-to lives, for anything that has one.
// The only place with SQL for it.
//
// One table rather than one per subject, because a standard, a plan
// inclusion and a system all answer the same question the same way, and
// four near-identical tables is four places to fix the next time a link
// needs to point at something new.

import { query, camelKeys, NotFoundError, ConflictError } from '../db.js';

const COLUMNS = `
  id, tenant_id, subject_type, subject_id, kind, label, url,
  process_template_id, standard_id, document_id, position,
  created_by, created_at, updated_at, deleted_at
`;

// The target's own name comes back with every read, so a screen never has
// to go and fetch three lists to draw one line.
const RESOLVED = `
  SELECT l.id, l.subject_type, l.subject_id, l.kind, l.label, l.url,
         l.process_template_id, l.standard_id, l.document_id, l.position,
         l.created_at, l.deleted_at,
         p.name AS process_name,
         s.title AS standard_title,
         d.title AS document_title,
         dom.name AS standard_domain
    FROM subject_links l
    LEFT JOIN process_templates p
      ON p.id = l.process_template_id AND p.deleted_at IS NULL
    LEFT JOIN standards s
      ON s.id = l.standard_id AND s.deleted_at IS NULL
    LEFT JOIN technology_domains dom ON dom.id = s.domain_id
    LEFT JOIN documents d
      ON d.id = l.document_id AND d.deleted_at IS NULL
`;

export async function listFor(tenantId, subjectType, subjectId) {
  const { rows } = await query(
    `${RESOLVED}
      WHERE l.tenant_id = $1 AND l.subject_type = $2 AND l.subject_id = $3
        AND l.deleted_at IS NULL
      ORDER BY l.position, lower(l.label)`,
    [tenantId, subjectType, subjectId],
  );
  return rows.map(camelKeys);
}

// Every subject of a type at once, so a list screen does one query rather
// than one per row.
export async function listForType(tenantId, subjectType) {
  const { rows } = await query(
    `${RESOLVED}
      WHERE l.tenant_id = $1 AND l.subject_type = $2 AND l.deleted_at IS NULL
      ORDER BY l.position, lower(l.label)`,
    [tenantId, subjectType],
  );
  return rows.map(camelKeys);
}

export async function countsForType(tenantId, subjectType) {
  const { rows } = await query(
    `SELECT subject_id, count(*)::integer AS n
       FROM subject_links
      WHERE tenant_id = $1 AND subject_type = $2 AND deleted_at IS NULL
      GROUP BY subject_id`,
    [tenantId, subjectType],
  );
  return new Map(rows.map((row) => [String(row.subject_id), row.n]));
}

export async function add(tenantId, link, { createdBy = null } = {}) {
  try {
    const { rows } = await query(
      `INSERT INTO subject_links
         (tenant_id, subject_type, subject_id, kind, label, url,
          process_template_id, standard_id, document_id, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING ${COLUMNS}`,
      [
        tenantId, link.subjectType, link.subjectId, link.kind, link.label,
        link.url ?? null, link.processTemplateId ?? null, link.standardId ?? null,
        link.documentId ?? null, link.position ?? 0, createdBy,
      ],
    );
    return camelKeys(rows[0]);
  } catch (err) {
    // The same label twice against the same thing is a copy and paste.
    if (err.code === '23505') {
      throw new ConflictError(`There is already a link called "${link.label}" on this.`);
    }
    throw err;
  }
}

// Nothing is hard deleted.
export async function remove(tenantId, id) {
  const { rows } = await query(
    `UPDATE subject_links SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('link not found');
  return { ok: true };
}
