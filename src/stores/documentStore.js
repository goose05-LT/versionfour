// Client documentation and its version history. The only place with SQL for
// either.
//
// Every query is scoped by tenant and by client, because a document belongs
// to exactly one client and that is what access is checked against. Nothing
// is hard deleted.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, domain_id, site_id, title, kind, summary, body,
  source, source_system_id, external_ref, last_fetched_at, status, review_due,
  created_by, updated_by, version, created_at, updated_at, deleted_at
`;

const VERSION_COLUMNS = `
  id, tenant_id, document_id, version, title, kind, summary, body,
  domain_id, site_id, status, changed_by, change_note, created_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// The names a screen needs beside the ids, fetched once here rather than by
// the caller looking each one up.
const JOINED = `
  d.domain_id, td.name AS domain_name, td.position AS domain_position,
  s.name AS site_name,
  sys.name AS system_name,
  u.name AS updated_by_name
`;

const JOINS = `
  LEFT JOIN technology_domains td ON td.id = d.domain_id AND td.deleted_at IS NULL
  LEFT JOIN sites s ON s.id = d.site_id AND s.deleted_at IS NULL
  LEFT JOIN systems sys ON sys.id = d.source_system_id AND sys.deleted_at IS NULL
  LEFT JOIN users u ON u.id = d.updated_by
`;

export async function listForClient(tenantId, clientId, filters = {}) {
  const where = ['d.tenant_id = $1', 'd.client_id = $2', 'd.deleted_at IS NULL'];
  const params = [tenantId, clientId];

  if (filters.domainId) {
    params.push(filters.domainId);
    where.push(`d.domain_id = $${params.length}`);
  }
  if (filters.siteId) {
    params.push(filters.siteId);
    where.push(`d.site_id = $${params.length}`);
  }
  if (filters.kind) {
    params.push(filters.kind);
    where.push(`d.kind = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`d.status = $${params.length}`);
  } else if (!filters.includeSuperseded) {
    // Superseded documents are kept on purpose and are not shown by
    // default. They answer what we used to do, which is a different
    // question from what we do.
    where.push("d.status <> 'superseded'");
  }

  const { rows } = await query(
    `SELECT ${prefixed(COLUMNS, 'd')}, ${JOINED}
       FROM documents d
       ${JOINS}
      WHERE ${where.join(' AND ')}
      ORDER BY td.position NULLS LAST, lower(d.title)`,
    params,
  );
  return rows.map(camelKeys);
}

// What this tenant actually calls things, so the screen offers the kinds in
// use rather than a list somebody made up.
export async function kindsInUse(tenantId) {
  const { rows } = await query(
    `SELECT kind, count(*)::integer AS n
       FROM documents
      WHERE tenant_id = $1 AND deleted_at IS NULL
      GROUP BY kind
      ORDER BY n DESC, kind`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function countsByClient(tenantId) {
  const { rows } = await query(
    `SELECT client_id, count(*)::integer AS n
       FROM documents
      WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'superseded'
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(COLUMNS, 'd')}, ${JOINED}, c.name AS client_name
       FROM documents d
       ${JOINS}
       JOIN clients c ON c.id = d.client_id
      WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function create(tenantId, data, userId) {
  const { rows } = await query(
    `INSERT INTO documents
       (tenant_id, client_id, domain_id, site_id, title, kind, summary, body,
        source, source_system_id, external_ref, last_fetched_at, status,
        review_due, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'note'), $7, COALESCE($8, '{}'::jsonb),
             COALESCE($9, 'hand'), $10, $11, $12, COALESCE($13, 'draft'),
             $14, $15, $15)
     RETURNING ${COLUMNS}`,
    [
      tenantId, data.clientId, data.domainId ?? null, data.siteId ?? null,
      data.title, data.kind ?? null, data.summary ?? null,
      data.body ? JSON.stringify(data.body) : null,
      data.source ?? null, data.sourceSystemId ?? null, data.externalRef ?? null,
      data.lastFetchedAt ?? null, data.status ?? null, data.reviewDue ?? null,
      userId ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// Every edit writes the content as it was into document_versions first, so
// the history is the record of what it used to say rather than a log of the
// fact that somebody pressed save.
export async function update(tenantId, id, data, version, userId, changeNote = null) {
  return tx(async (client) => {
    const { rows: currentRows } = await client.query(
      `SELECT ${COLUMNS} FROM documents
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [tenantId, id],
    );
    const current = currentRows[0];
    if (!current) throw new NotFoundError('document not found');
    if (current.version !== version) {
      throw new ConflictError('that document changed since you opened it');
    }

    await client.query(
      `INSERT INTO document_versions
         (tenant_id, document_id, version, title, kind, summary, body,
          domain_id, site_id, status, changed_by, change_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        tenantId, id, current.version, current.title, current.kind,
        current.summary, current.body, current.domain_id, current.site_id,
        current.status, userId ?? null, changeNote,
      ],
    );

    const { rows } = await client.query(
      `UPDATE documents
          SET title = COALESCE($4, title),
              kind = COALESCE($5, kind),
              summary = CASE WHEN $6::boolean THEN $7 ELSE summary END,
              body = COALESCE($8::jsonb, body),
              domain_id = CASE WHEN $9::boolean THEN $10 ELSE domain_id END,
              site_id = CASE WHEN $11::boolean THEN $12 ELSE site_id END,
              status = COALESCE($13, status),
              review_due = CASE WHEN $14::boolean THEN $15 ELSE review_due END,
              updated_by = $16,
              version = version + 1,
              updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        RETURNING ${COLUMNS}`,
      [
        tenantId, id, version,
        data.title ?? null, data.kind ?? null,
        // Clearing a field and leaving it alone are different instructions,
        // so each nullable one carries a flag saying which this is.
        data.summary !== undefined, data.summary ?? null,
        data.body ? JSON.stringify(data.body) : null,
        data.domainId !== undefined, data.domainId ?? null,
        data.siteId !== undefined, data.siteId ?? null,
        data.status ?? null,
        data.reviewDue !== undefined, data.reviewDue ?? null,
        userId ?? null,
      ],
    );
    if (!rows[0]) throw new ConflictError('that document changed since you opened it');
    return camelKeys(rows[0]);
  });
}

export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE documents SET deleted_at = now(), version = version + 1
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (!rows[0]) throw new ConflictError('that document changed since you opened it');
  return true;
}

export async function versions(tenantId, documentId) {
  const { rows } = await query(
    `SELECT ${prefixed(VERSION_COLUMNS, 'v')}, u.name AS changed_by_name
       FROM document_versions v
       LEFT JOIN users u ON u.id = v.changed_by
      WHERE v.tenant_id = $1 AND v.document_id = $2
      ORDER BY v.version DESC`,
    [tenantId, documentId],
  );
  return rows.map(camelKeys);
}

export async function findVersion(tenantId, documentId, version) {
  const { rows } = await query(
    `SELECT ${VERSION_COLUMNS} FROM document_versions
      WHERE tenant_id = $1 AND document_id = $2 AND version = $3`,
    [tenantId, documentId, version],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}
