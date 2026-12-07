// Client documentation and its version history. The only place with SQL for
// either.
//
// Every query is scoped by tenant and by client, because a document belongs
// to exactly one client and that is what access is checked against. Nothing
// is hard deleted.

import {
  query, tx, camelKeys, noRowError, ConflictError, NotFoundError,
} from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, domain_id, site_id, title, kind, summary, body,
  tags, scope,
  source, source_system_id, external_ref, last_fetched_at, status, review_due,
  review_months, instead_of_id,
  created_by, updated_by, version, created_at, updated_at, deleted_at
`;

const VERSION_COLUMNS = `
  id, tenant_id, document_id, version, title, kind, summary, body,
  tags, scope, domain_id, site_id, status, changed_by, change_note, created_at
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
  u.name AS updated_by_name,
  -- Who wrote it, not only who touched it last. Glyn asked for the
  -- author, and a document whose only name is the last person to fix a
  -- typo credits the wrong person.
  a.name AS created_by_name,
  -- The universal document this one stands in for, where it does.
  -- Carried on the row rather than fetched after it, because every
  -- screen that draws the document has to say so, and a title fetched
  -- separately is a moment where the document is up without its
  -- exception showing.
  io.title AS instead_of_title,
  -- Which systems this document names. On the row because the finder
  -- filters in the browser over the list it already has, and a filter
  -- that costs a request is a filter people stop using. The index on
  -- (tenant_id, subject_type, subject_id) is what makes this cheap.
  --
  -- Objects rather than two parallel arrays, so the menu can label an
  -- option without a second lookup, and ordered by name so two
  -- documents naming the same pair list them the same way round.
  (SELECT COALESCE(
            jsonb_agg(jsonb_build_object('id', sy.id, 'name', sy.name)
                      ORDER BY lower(sy.name)),
            '[]'::jsonb)
     FROM subject_links sl
     JOIN systems sy ON sy.id = sl.system_id AND sy.deleted_at IS NULL
    WHERE sl.subject_type = 'document' AND sl.subject_id = d.id
      AND sl.deleted_at IS NULL) AS systems
`;

const JOINS = `
  LEFT JOIN technology_domains td ON td.id = d.domain_id AND td.deleted_at IS NULL
  LEFT JOIN sites s ON s.id = d.site_id AND s.deleted_at IS NULL
  LEFT JOIN systems sys ON sys.id = d.source_system_id AND sys.deleted_at IS NULL
  LEFT JOIN users u ON u.id = d.updated_by
  LEFT JOIN users a ON a.id = d.created_by
  -- Tenant scoped like every join here. A uuid that arrived in a
  -- request body must not resolve to somebody else's title.
  LEFT JOIN documents io
    ON io.id = d.instead_of_id AND io.tenant_id = d.tenant_id AND io.deleted_at IS NULL
`;

export async function listForClient(tenantId, clientId, filters = {}) {
  // Written about this client. A universal document is owned by our own
  // company's row so that access has something to check, and listing it
  // here would be a claim that somebody wrote it for this client.
  const where = [
    'd.tenant_id = $1', 'd.client_id = $2', 'd.deleted_at IS NULL',
    "d.scope = 'client'",
  ];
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

// How we do a thing everywhere, rather than how it is done at one
// client. Not scoped to a client on purpose: that is the whole point of
// them, and the row they hang off is an implementation detail of the
// access rule rather than something anybody should filter on.
export async function listUniversal(tenantId, filters = {}) {
  const where = ['d.tenant_id = $1', 'd.deleted_at IS NULL', "d.scope = 'universal'"];
  const params = [tenantId];

  if (filters.domainId) {
    params.push(filters.domainId);
    where.push(`d.domain_id = $${params.length}`);
  }
  if (filters.kind) {
    params.push(filters.kind);
    where.push(`d.kind = $${params.length}`);
  }
  if (filters.tag) {
    params.push(filters.tag);
    where.push(`$${params.length} = ANY(d.tags)`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`d.status = $${params.length}`);
  } else if (!filters.includeSuperseded) {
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

// --- doing it differently ------------------------------------------------
//
// Glyn, 02/12/2026, with a client's documents open: "There should only
// be a link to universal document or a universal document. Any
// exceptions should be flagged differently."
//
// A universal document is how we do a thing at every client. A client
// that does not do it that way says so on their own document, and both
// screens have to show it: the client's, so nobody follows a guide
// that does not apply to them, and the universal one, so nobody edits
// "how we do backups" without being told it is not how four of them do
// backups.

// Who does this universal document differently.
export async function exceptionsTo(tenantId, documentId) {
  const { rows } = await query(
    `SELECT d.id, d.title, d.status, d.client_id, c.name AS client_name
       FROM documents d
       JOIN clients c
         ON c.id = d.client_id AND c.tenant_id = d.tenant_id AND c.deleted_at IS NULL
      WHERE d.tenant_id = $1 AND d.instead_of_id = $2 AND d.deleted_at IS NULL
      ORDER BY lower(c.name)`,
    [tenantId, documentId],
  );
  return rows.map(camelKeys);
}

// How many clients do each universal document differently, for the list
// that shows them all. One query rather than one per row.
export async function exceptionCounts(tenantId) {
  const { rows } = await query(
    `SELECT instead_of_id, count(*)::integer AS n
       FROM documents
      WHERE tenant_id = $1 AND instead_of_id IS NOT NULL AND deleted_at IS NULL
      GROUP BY instead_of_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.instead_of_id, row.n]));
}

// Which universal documents this one client has an answer of their own
// for, so their page can draw that answer in place of the guide.
export async function exceptionsForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT instead_of_id, id, title, status
       FROM documents
      WHERE tenant_id = $1 AND client_id = $2
        AND instead_of_id IS NOT NULL AND deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return new Map(rows.map((row) => [row.instead_of_id, camelKeys(row)]));
}

// Is this a universal document of ours. Asked before a document is
// written down as standing in for it, because the foreign key can say
// the row exists and cannot say what it is or whose it is.
export async function isUniversal(tenantId, documentId) {
  const { rows } = await query(
    `SELECT title FROM documents
      WHERE tenant_id = $1 AND id = $2 AND scope = 'universal' AND deleted_at IS NULL`,
    [tenantId, documentId],
  );
  return rows[0] ? { title: rows[0].title } : null;
}

// Every tag in use and how many documents carry it, so the screen can
// offer what exists rather than inviting a forty-first spelling of
// "backup".
export async function tagsInUse(tenantId) {
  const { rows } = await query(
    `SELECT tag, count(*)::integer AS n
       FROM documents, unnest(tags) AS tag
      WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'superseded'
      GROUP BY tag
      ORDER BY n DESC, tag`,
    [tenantId],
  );
  return rows.map((row) => ({ tag: row.tag, count: row.n }));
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
        -- Universal documents are counted in nobody's total. A client
        -- with 38 universal guides and nothing written about them has
        -- nothing written about them, and this number is read as the
        -- answer to exactly that question.
        AND scope = 'client'
      GROUP BY client_id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.client_id, row.n]));
}

// Which client each of these documents belongs to, in one query.
// Entitlement is checked against the client, and a screen that draws
// forty documents must not ask forty times to find out whose they are.
export async function clientIdsFor(tenantId, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return new Map();
  const { rows } = await query(
    `SELECT id, client_id FROM documents
      WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
    [tenantId, ids],
  );
  return new Map(rows.map((row) => [row.id, row.client_id]));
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
        tags, scope,
        source, source_system_id, external_ref, last_fetched_at, status,
        review_due, review_months, instead_of_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'how-to'), $7, COALESCE($8, '{}'::jsonb),
             COALESCE($9::text[], '{}'::text[]), COALESCE($10::text, 'client'),
             COALESCE($11, 'hand'), $12, $13, $14, COALESCE($15, 'draft'),
             $16, $17, $18::uuid, $19, $19)
     RETURNING ${COLUMNS}`,
    [
      tenantId, data.clientId, data.domainId ?? null, data.siteId ?? null,
      data.title, data.kind ?? null, data.summary ?? null,
      data.body ? JSON.stringify(data.body) : null,
      data.tags ?? null, data.scope ?? null,
      data.source ?? null, data.sourceSystemId ?? null, data.externalRef ?? null,
      data.lastFetchedAt ?? null, data.status ?? null, data.reviewDue ?? null,
      data.reviewMonths ?? null,
      // Set at birth as well as later, because the useful moment to say
      // a client does this differently is while writing the document
      // that says how they do it.
      data.insteadOfId ?? null,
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
          tags, scope, domain_id, site_id, status, changed_by, change_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        tenantId, id, current.version, current.title, current.kind,
        current.summary, current.body, current.tags, current.scope,
        current.domain_id, current.site_id,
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
              review_months = CASE WHEN $18::boolean THEN $19 ELSE review_months END,
              instead_of_id = CASE WHEN $20::boolean THEN $21::uuid ELSE instead_of_id END,
              tags = COALESCE($17::text[], tags),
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
        // Tags come as a whole list or not at all: there is no editing
        // one tag, only saying what the tags now are.
        data.tags ?? null,
        // Null here is "use whatever Admin says", which is a different
        // fact from a period somebody chose, so it carries a flag too.
        data.reviewMonths !== undefined, data.reviewMonths ?? null,
        // And null here is "this is not an exception to anything", which
        // is the normal case and has to be reachable from the screen
        // that set it in the first place.
        data.insteadOfId !== undefined, data.insteadOfId ?? null,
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
  if (!rows[0]) {
    throw await noRowError('documents', tenantId, id, {
      thing: 'document', conflict: 'that document changed since you opened it',
    });
  }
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
