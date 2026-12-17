// Search across clients, sites, assets, documents and networks.
//
// The only place with SQL for it. Every query is scoped by tenant and by
// which clients the person asking may see, and every result carries the
// client it belongs to so a screen can say whose it is.
//
// This comment used to say the route checked entitlement on the way out.
// It did not, and nothing else did either: until migration 048 there was
// no such thing as entitlement in this codebase. A comment describing a
// check that does not exist is worse than no comment, because the next
// person reads it and does not go looking. The check is in the WHERE now.
//
// Deliberately ILIKE rather than a trigram or full text index. Postgres
// extensions have to be allow-listed through Azure's `azure.extensions`
// server parameter, and a search that works locally and fails on deploy is
// worse than a plain one that works in both. When the row counts make this
// too slow, the fix is an index decision taken with real numbers, not a
// guess taken now.
//
// Two rules this file exists to keep:
//
// Every type is counted as well as listed. A capped list that says "there
// may be more" is the same failure as a stale page that looks fresh: the
// reader cannot tell what they did not see. So each type comes back as the
// rows and the true number of them, and the screen says "25 of 37".
//
// Every row carries the fields that were searched, not only the ones that
// are drawn. A document that matched on a sentence three screens down has
// to be able to say so, and it cannot if the sentence was left behind in
// the database.

import { query, camelKeys } from '../db.js';
import { visibilityClause } from './visibility.js';

const PER_TYPE = 25;
// What a single request will return for one type however it is asked. A
// search is not an export.
export const MAX_PER_TYPE = 200;

// Escapes the LIKE wildcards so searching for "10.0.1.%" finds what somebody
// typed rather than everything.
function contains(term) {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// The words inside a document, asked properly.
//
// `body::text ILIKE` was the old test, and it searched the JSON itself:
// "sections", "title", "text" and "key" are in every document ever written,
// so those four words matched all of them. Reading the array out means the
// database agrees with what the screen then says it found, and a row that
// turns up can always explain itself.
const sectionsMatch = (param) => `
  EXISTS (
    SELECT 1 FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(d.body -> 'sections') = 'array'
           THEN d.body -> 'sections' ELSE '[]'::jsonb END
    ) AS s
    WHERE s ->> 'title' ILIKE ${param} OR s ->> 'text' ILIKE ${param}
  )
  OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(d.body -> 'prerequisites') = 'array'
           THEN d.body -> 'prerequisites' ELSE '[]'::jsonb END
    ) AS p
    WHERE p ->> 'text' ILIKE ${param}
  )`;

// One definition per type, so the rows and the count are the same question
// asked twice rather than two questions that can drift apart.
const SOURCES = {
  clients: {
    select: 'c.id, c.name, c.top_level_name, c.status, c.accounts_id, c.itglue_id',
    from: 'clients c',
    where: `c.tenant_id = $1 AND c.deleted_at IS NULL AND NOT c.is_self
            AND (c.name ILIKE $2 OR c.accounts_id ILIKE $2 OR c.itglue_id ILIKE $2)`,
    order: 'lower(c.name)',
  },
  sites: {
    select: 's.id, s.name, s.client_id, c.name AS client_name, s.address',
    from: `sites s
           JOIN clients c ON c.id = s.client_id AND c.deleted_at IS NULL`,
    where: `s.tenant_id = $1 AND s.deleted_at IS NULL
            AND (s.name ILIKE $2 OR s.address::text ILIKE $2)`,
    order: 'lower(s.name)',
  },
  assets: {
    select: `a.id, a.name, a.client_id, c.name AS client_name,
             a.inventory_number, a.username, a.source_type_name, t.name AS type_name`,
    from: `assets a
           JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
           LEFT JOIN asset_types t ON t.id = a.asset_type_id`,
    where: `a.tenant_id = $1 AND a.deleted_at IS NULL
            AND (a.name ILIKE $2 OR a.inventory_number ILIKE $2 OR a.username ILIKE $2)`,
    order: 'lower(a.name)',
  },
  documents: {
    // The body comes with it. The screen runs the same matching rules the
    // document lists run, and says which section the words were in: it
    // cannot do that from a title and a client name.
    select: `d.id, d.title, d.kind, d.scope, d.client_id, c.name AS client_name,
             c.is_self AS client_is_self, d.summary, d.status, d.tags, d.body,
             d.domain_id, td.name AS domain_name`,
    from: `documents d
           JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
           LEFT JOIN technology_domains td ON td.id = d.domain_id`,
    where: `d.tenant_id = $1 AND d.deleted_at IS NULL
            AND (d.title ILIKE $2 OR d.summary ILIKE $2
                 OR array_to_string(d.tags, ' ') ILIKE $2
                 OR ${sectionsMatch('$2')})`,
    order: 'lower(d.title)',
  },
  networks: {
    select: `n.id, n.name, n.kind, n.client_id, c.name AS client_name,
             n.vlan_id, n.cidr, n.ssid, n.gateway, n.notes, s.name AS site_name`,
    from: `networks n
           JOIN clients c ON c.id = n.client_id AND c.deleted_at IS NULL
           LEFT JOIN sites s ON s.id = n.site_id`,
    where: `n.tenant_id = $1 AND n.deleted_at IS NULL
            AND (n.name ILIKE $2 OR n.cidr ILIKE $2 OR n.ssid ILIKE $2
                 OR n.notes ILIKE $2 OR n.gateway ILIKE $2)`,
    order: 'lower(n.name)',
  },
};

export const TYPES = Object.keys(SOURCES);

async function look(source, params, perType, visible) {
  const where = visible ? `(${source.where}) AND ${visible}` : source.where;
  const limit = '$' + (params.length + 1);
  const [rows, counted] = await Promise.all([
    query(
      `SELECT ${source.select}
         FROM ${source.from}
        WHERE ${where}
        ORDER BY ${source.order} LIMIT ${limit}`,
      [...params, perType],
    ),
    query(
      `SELECT count(*)::int AS n FROM ${source.from} WHERE ${where}`,
      params,
    ),
  ]);
  return { rows: rows.rows.map(camelKeys), total: counted.rows[0]?.n ?? 0 };
}

// `access` is which clients the person asking may see. Search is the
// broadest read in the product: one box that reaches into every table
// at once. If entitlement were going to be forgotten anywhere it would
// be here, and here is where forgetting it matters most.
//
// `types` is which of them this account may read at all, which is a
// different question from which clients it may see. A level that holds
// plans and nothing else must not be able to reach every client's
// documents through the one box that searches all of them. A type left
// out is reported as empty rather than left off the answer, because the
// screen counts on all five being there.
export async function search(tenantId, term, {
  perType = PER_TYPE, access = null, types = TYPES,
} = {}) {
  const capped = Math.max(1, Math.min(Number(perType) || PER_TYPE, MAX_PER_TYPE));
  const params = [tenantId, contains(term)];

  // Every source joins clients as `c`, so one clause covers all five.
  //
  // `c.is_self OR` because our own company is not a client and is not
  // in this. A universal document is owned by the self row, and a
  // technician who looks after three clients still works here. See
  // migration 048.
  const clause = visibilityClause(access, 'c.id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  const visible = clause ? `(c.is_self OR ${clause})` : null;

  const wanted = TYPES.filter((type) => types.includes(type));
  const found = await Promise.all(
    wanted.map((type) => look(SOURCES[type], params, capped, visible)),
  );

  const answer = Object.fromEntries(TYPES.map((type) => [type, { rows: [], total: 0 }]));
  wanted.forEach((type, i) => { answer[type] = found[i]; });
  return answer;
}
