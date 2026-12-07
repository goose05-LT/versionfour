// What was done for a client, and how we know. The only place with SQL
// for commitment_events.
//
// There is no commitments table to read: which commitments a client has is
// derived from the plan matrix in domain/planMatrix.js, and whether each
// one is in date is worked out in domain/commitments.js. This store only
// holds the things that happened.

import {
  query, camelKeys, blankToNull, noRowError,
} from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, feature_id, period_start, period_end,
  grade, value, unit, ticket_ref, document_id, link_url, note, source,
  confirmed_by, confirmed_at, fetched_at,
  version, created_at, updated_at, deleted_at
`;

const JOINED = `
  ${COLUMNS.trim().split(/\s*,\s*/).map((c) => `e.${c}`).join(', ')},
  u.name AS confirmed_by_name,
  f.name AS feature_name,
  d.title AS document_title
`;

const FROM = `
  FROM commitment_events e
  LEFT JOIN users u ON u.id = e.confirmed_by
  LEFT JOIN plan_features f ON f.id = e.feature_id AND f.deleted_at IS NULL
  LEFT JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
`;

// Everything recorded for one client. Scoped by tenant and by client, like
// every other read of client data.
export async function listForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${JOINED} ${FROM}
      WHERE e.tenant_id = $1 AND e.client_id = $2 AND e.deleted_at IS NULL
      ORDER BY e.period_start DESC, f.name`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

// One inclusion across every client, for the cross-client "what is due"
// list. Not written against yet, and here because the index is.
export async function listForFeature(tenantId, featureId) {
  const { rows } = await query(
    `SELECT ${JOINED} ${FROM}
      WHERE e.tenant_id = $1 AND e.feature_id = $2 AND e.deleted_at IS NULL
      ORDER BY e.period_start DESC`,
    [tenantId, featureId],
  );
  return rows.map(camelKeys);
}

export async function find(tenantId, id) {
  const { rows } = await query(
    `SELECT ${JOINED} ${FROM}
      WHERE e.tenant_id = $1 AND e.id = $2 AND e.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// Record that a commitment was met in a period.
//
// One row per client, inclusion and period: confirming the same quarter
// twice is a correction of the first, not a second review held. So this
// upserts, and bumps the version rather than leaving two rows that
// disagree.
export async function record(tenantId, data, { confirmedBy = null } = {}) {
  const { rows } = await query(
    `INSERT INTO commitment_events
       (tenant_id, client_id, feature_id, period_start, period_end,
        grade, value, unit, ticket_ref, document_id, link_url, note,
        source, confirmed_by, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (client_id, feature_id, period_start) WHERE deleted_at IS NULL
     DO UPDATE SET grade = EXCLUDED.grade,
                   period_end = EXCLUDED.period_end,
                   value = EXCLUDED.value,
                   unit = EXCLUDED.unit,
                   ticket_ref = EXCLUDED.ticket_ref,
                   document_id = EXCLUDED.document_id,
                   link_url = EXCLUDED.link_url,
                   note = EXCLUDED.note,
                   source = EXCLUDED.source,
                   confirmed_by = EXCLUDED.confirmed_by,
                   confirmed_at = now(),
                   fetched_at = EXCLUDED.fetched_at,
                   version = commitment_events.version + 1,
                   updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, data.clientId, data.featureId, data.periodStart, data.periodEnd,
      data.grade, blankToNull(data.value), blankToNull(data.unit),
      blankToNull(data.ticketRef), data.documentId ?? null, blankToNull(data.linkUrl),
      blankToNull(data.note), data.source ?? 'hand', confirmedBy,
      data.fetchedAt ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// Nothing is hard deleted. Unrecording a confirmation is itself a thing
// that happened, and the row stays so an audit can see it did.
export async function remove(tenantId, id) {
  const { rows } = await query(
    `UPDATE commitment_events SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) {
    throw await noRowError('commitment_events', tenantId, id, { thing: 'record' });
  }
  return { ok: true };
}
