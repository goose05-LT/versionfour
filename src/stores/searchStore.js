// Search across clients, sites, assets, documents and networks.
//
// The only place with SQL for it. Every query is scoped by tenant, and every
// result carries the client it belongs to so the route can check entitlement
// on the way out rather than trusting the search to have done it.
//
// Deliberately ILIKE rather than a trigram or full text index. Postgres
// extensions have to be allow-listed through Azure's `azure.extensions`
// server parameter, and a search that works locally and fails on deploy is
// worse than a plain one that works in both. When the row counts make this
// too slow, the fix is an index decision taken with real numbers, not a
// guess taken now.

import { query, camelKeys } from '../db.js';

const PER_TYPE = 8;

// Escapes the LIKE wildcards so searching for "10.0.1.%" finds what somebody
// typed rather than everything.
function contains(term) {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function search(tenantId, term, { perType = PER_TYPE } = {}) {
  const like = contains(term);
  const params = [tenantId, like, perType];

  const [clients, sites, assets, documents, networks] = await Promise.all([
    query(
      `SELECT id, name, top_level_name, status
         FROM clients
        WHERE tenant_id = $1 AND deleted_at IS NULL AND NOT is_self
          AND (name ILIKE $2 OR accounts_id ILIKE $2 OR itglue_id ILIKE $2)
        ORDER BY lower(name) LIMIT $3`,
      params,
    ),
    query(
      `SELECT s.id, s.name, s.client_id, c.name AS client_name, s.address
         FROM sites s JOIN clients c ON c.id = s.client_id AND c.deleted_at IS NULL
        WHERE s.tenant_id = $1 AND s.deleted_at IS NULL
          AND (s.name ILIKE $2 OR s.address::text ILIKE $2)
        ORDER BY lower(s.name) LIMIT $3`,
      params,
    ),
    query(
      `SELECT a.id, a.name, a.client_id, c.name AS client_name,
              a.inventory_number, a.source_type_name, t.name AS type_name
         FROM assets a
         JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
         LEFT JOIN asset_types t ON t.id = a.asset_type_id
        WHERE a.tenant_id = $1 AND a.deleted_at IS NULL
          AND (a.name ILIKE $2 OR a.inventory_number ILIKE $2 OR a.username ILIKE $2)
        ORDER BY lower(a.name) LIMIT $3`,
      params,
    ),
    query(
      `SELECT d.id, d.title, d.kind, d.client_id, c.name AS client_name,
              d.summary, d.status, td.name AS domain_name
         FROM documents d
         JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
         LEFT JOIN technology_domains td ON td.id = d.domain_id
        WHERE d.tenant_id = $1 AND d.deleted_at IS NULL
          AND (d.title ILIKE $2 OR d.summary ILIKE $2 OR d.body::text ILIKE $2)
        ORDER BY lower(d.title) LIMIT $3`,
      params,
    ),
    query(
      `SELECT n.id, n.name, n.kind, n.client_id, c.name AS client_name,
              n.vlan_id, n.cidr, n.ssid, s.name AS site_name
         FROM networks n
         JOIN clients c ON c.id = n.client_id AND c.deleted_at IS NULL
         LEFT JOIN sites s ON s.id = n.site_id
        WHERE n.tenant_id = $1 AND n.deleted_at IS NULL
          AND (n.name ILIKE $2 OR n.cidr ILIKE $2 OR n.ssid ILIKE $2
               OR n.notes ILIKE $2 OR n.gateway ILIKE $2)
        ORDER BY lower(n.name) LIMIT $3`,
      params,
    ),
  ]);

  return {
    clients: clients.rows.map(camelKeys),
    sites: sites.rows.map(camelKeys),
    assets: assets.rows.map(camelKeys),
    documents: documents.rows.map(camelKeys),
    networks: networks.rows.map(camelKeys),
  };
}
