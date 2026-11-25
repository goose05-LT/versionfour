// client_links: how a client is joined to a system that is not Halo.
// The only place with SQL for that table.
//
// Halo stays on clients.halo_id. See migration 033 for why.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, source, external_id, external_name,
  matched_by, confirmed_by, confirmed_at, last_seen_at,
  version, created_at, updated_at
`;

export async function listForSource(tenantId, source) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM client_links
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
      ORDER BY external_name NULLS LAST, external_id`,
    [tenantId, source],
  );
  return rows.map(camelKeys);
}

// Every link for one client, across every source. What the client page
// asks for, so one query answers the whole Integrations section.
export async function listForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM client_links
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL
      ORDER BY source`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function findForClient(tenantId, clientId, source) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM client_links
      WHERE tenant_id = $1 AND client_id = $2 AND source = $3 AND deleted_at IS NULL`,
    [tenantId, clientId, source],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// Join a client to an external id.
//
// One statement rather than a check and then an insert, because two
// administrators on the matching screen at the same time is exactly when
// this would go wrong and the unique index is the only thing that
// actually stops it.
//
// Soft deleted rows are revived rather than inserted alongside: the
// partial unique index allows a second row once the first is deleted,
// and two rows for one client would then both come back if the delete
// were ever undone.
export async function link(tenantId, {
  clientId, source, externalId, externalName = null,
  matchedBy = 'person', confirmedBy = null,
}) {
  const confirmedAt = matchedBy === 'person' ? new Date() : null;

  const { rows } = await query(
    `INSERT INTO client_links
       (tenant_id, client_id, source, external_id, external_name,
        matched_by, confirmed_by, confirmed_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (tenant_id, client_id, source) WHERE deleted_at IS NULL
     DO UPDATE SET
       external_id = EXCLUDED.external_id,
       external_name = EXCLUDED.external_name,
       matched_by = EXCLUDED.matched_by,
       confirmed_by = EXCLUDED.confirmed_by,
       confirmed_at = EXCLUDED.confirmed_at,
       last_seen_at = now(),
       version = client_links.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, clientId, source, String(externalId), externalName,
      matchedBy, confirmedBy, confirmedAt,
    ],
  );
  return camelKeys(rows[0]);
}

// Several at once, for the "accept the obvious ones" button.
//
// Deliberately NOT one transaction. There are two unique indexes on this
// table and ON CONFLICT can only be told about one of them, so a clash
// on the other arrives as a raised 23505. Inside a transaction that
// aborts the whole thing and every later statement fails with it, so one
// organisation losing a race would refuse the other thirty.
//
// These links are independent of each other and each insert is
// idempotent, so a row at a time is both correct and the only shape that
// can report "thirty joined, one refused, and here is which".
export async function linkMany(tenantId, source, proposals, { matchedBy = 'name', confirmedBy = null } = {}) {
  const linked = [];
  const refused = [];
  const confirmedAt = matchedBy === 'person' ? new Date() : null;

  for (const proposal of proposals) {
    try {
      const { rows } = await query(
        `INSERT INTO client_links
           (tenant_id, client_id, source, external_id, external_name,
            matched_by, confirmed_by, confirmed_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (tenant_id, client_id, source) WHERE deleted_at IS NULL
         DO NOTHING
         RETURNING id`,
        [
          tenantId, proposal.clientId, source, String(proposal.externalId),
          proposal.externalName ?? null, matchedBy, confirmedBy, confirmedAt,
        ],
      );
      if (rows.length > 0) linked.push(proposal.externalId);
      else refused.push({ externalId: proposal.externalId, reason: 'that client is already joined to something' });
    } catch (err) {
      // The other index: this organisation is already joined to a
      // different client. Named, not swallowed.
      if (err.code === '23505') {
        refused.push({ externalId: proposal.externalId, reason: 'that organisation is joined to another client' });
        continue;
      }
      throw err;
    }
  }
  return { linked: linked.length, refused };
}

// Nothing is hard deleted.
export async function unlink(tenantId, clientId, source) {
  const { rowCount } = await query(
    `UPDATE client_links SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND source = $3 AND deleted_at IS NULL`,
    [tenantId, clientId, source],
  );
  return rowCount;
}

// A person confirming a link that a name match made. The link does not
// change; what changes is that somebody has now looked at it.
export async function confirm(tenantId, clientId, source, userId) {
  const { rows } = await query(
    `UPDATE client_links
        SET matched_by = 'person', confirmed_by = $4, confirmed_at = now(),
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND source = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, clientId, source, userId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// Mark the ids the vendor still reports. Never deletes: a short list
// from a half failed call must not unjoin forty clients.
export async function markSeen(tenantId, source, externalIds) {
  if (!Array.isArray(externalIds) || externalIds.length === 0) return 0;
  const { rowCount } = await query(
    `UPDATE client_links SET last_seen_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
        AND external_id = ANY($3)`,
    [tenantId, source, externalIds.map(String)],
  );
  return rowCount;
}

// Several at once. Confirming is a person saying they have looked at
// the list, and looking at a list is one act rather than sixty, so
// the screen offers it in one go and this is what that calls.
//
// Only rows that are actually matched by name are touched: a client
// id that is already confirmed, or not joined at all, is skipped
// rather than counted, so the number that comes back is the number
// that changed.
export async function confirmMany(tenantId, source, clientIds, userId) {
  if (!Array.isArray(clientIds) || clientIds.length === 0) return { confirmed: 0 };
  const { rowCount } = await query(
    `UPDATE client_links
        SET matched_by = 'person', confirmed_by = $4, confirmed_at = now(),
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
        AND matched_by = 'name'
        AND client_id = ANY($3::uuid[])`,
    [tenantId, source, clientIds, userId],
  );
  return { confirmed: rowCount };
}
