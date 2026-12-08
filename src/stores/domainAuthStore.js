// domain_authentication: what EasyDMARC says about a client's sending
// domains. The only place with SQL for that table.
//
// One writer, because EasyDMARC has one call. Huntress needed two
// because it has a cheap all-organisations list and a per organisation
// detail; EasyDMARC has no equivalent of the first.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, external_id, external_name,
  domains_total, sending_total, parked_total,
  reject_count, quarantine_count, none_count, missing_count, invalid_count,
  overall_compliance, window_start, window_end,
  domains, fetched_at, last_error,
  version, created_at, updated_at
`;

export async function listForTenant(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM domain_authentication
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function findForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM domain_authentication
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function record(tenantId, { clientId, externalId, externalName, reading }) {
  const { rows } = await query(
    `INSERT INTO domain_authentication
       (tenant_id, client_id, external_id, external_name,
        domains_total, sending_total, parked_total,
        reject_count, quarantine_count, none_count, missing_count, invalid_count,
        overall_compliance, window_start, window_end, domains, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
     ON CONFLICT (tenant_id, client_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       external_id = EXCLUDED.external_id,
       external_name = COALESCE(EXCLUDED.external_name, domain_authentication.external_name),
       domains_total = EXCLUDED.domains_total,
       sending_total = EXCLUDED.sending_total,
       parked_total = EXCLUDED.parked_total,
       reject_count = EXCLUDED.reject_count,
       quarantine_count = EXCLUDED.quarantine_count,
       none_count = EXCLUDED.none_count,
       missing_count = EXCLUDED.missing_count,
       invalid_count = EXCLUDED.invalid_count,
       overall_compliance = EXCLUDED.overall_compliance,
       window_start = EXCLUDED.window_start,
       window_end = EXCLUDED.window_end,
       domains = EXCLUDED.domains,
       fetched_at = now(),
       last_error = NULL,
       version = domain_authentication.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, clientId, String(externalId), externalName ?? null,
      reading?.domainsTotal ?? null,
      reading?.sendingTotal ?? null,
      reading?.parkedTotal ?? null,
      reading?.rejectCount ?? null,
      reading?.quarantineCount ?? null,
      reading?.noneCount ?? null,
      reading?.missingCount ?? null,
      reading?.invalidCount ?? null,
      reading?.overallCompliance ?? null,
      reading?.windowStart ?? null,
      reading?.windowEnd ?? null,
      reading?.domains ? JSON.stringify(reading.domains) : null,
    ],
  );
  return camelKeys(rows[0]);
}

// A fetch that failed. The reading is left exactly as it was and the
// error recorded beside it, so an old row says why it is old rather
// than just looking neglected.
//
// An INSERT as well as an UPDATE, and that is the whole point of the
// change on 08/12/2026. It was an UPDATE alone, so a client with no row
// yet matched nothing, rowCount came back 0 and the error was dropped
// on the floor. That is precisely the case that matters: a connector
// failing BEFORE it has ever succeeded is the one with no row, and it
// is the one nobody finds out about.
//
// Seen in production. The EasyDMARC sync had failed for all twelve
// joined clients every night since at least the 5th, and the client
// screens said "read: false, lastError: null", which reads as nobody
// having got round to it rather than as something broken.
export async function recordError(tenantId, clientId, message, externalId = null) {
  const { rows } = await query(
    `INSERT INTO domain_authentication (tenant_id, client_id, external_id, last_error)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, client_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       last_error = EXCLUDED.last_error,
       -- The group this row is about is not what failed, so an insert
       -- that had nothing to name must not blank one we already knew.
       external_id = COALESCE(NULLIF(EXCLUDED.external_id, ''), domain_authentication.external_id),
       version = domain_authentication.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    // external_id is NOT NULL, and when the read never got far enough to
    // name a group there is nothing true to put in it. The empty string
    // says "we do not know" without inventing an id that would later
    // read like a real one.
    [tenantId, clientId, externalId === null ? '' : String(externalId), String(message).slice(0, 500)],
  );
  return camelKeys(rows[0]);
}

// A client no longer joined to EasyDMARC keeps no reading: leaving one
// would have the Security section answering from domains this client
// is not joined to any more.
export async function forget(tenantId, clientId) {
  const { rowCount } = await query(
    `UPDATE domain_authentication SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rowCount;
}
