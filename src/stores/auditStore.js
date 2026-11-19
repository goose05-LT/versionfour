// audit_log. Appended to, never updated and never deleted from.
//
// Reads are recorded as well as writes, because in a documentation platform
// the interesting event is somebody opening a client's documentation.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, at, action, outcome,
  actor_user_id, actor_label, object_type, object_id, client_id,
  detail, ip, user_agent, request_id
`;

export async function record(entry) {
  const {
    tenantId = null,
    action,
    outcome = 'ok',
    actorUserId = null,
    actorLabel = null,
    objectType = null,
    objectId = null,
    clientId = null,
    detail = {},
    ip = null,
    userAgent = null,
    requestId = null,
  } = entry;

  const { rows } = await query(
    `INSERT INTO audit_log
       (tenant_id, action, outcome, actor_user_id, actor_label,
        object_type, object_id, client_id, detail, ip, user_agent, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id, at`,
    [
      tenantId, action, outcome, actorUserId, actorLabel,
      objectType, objectId, clientId, JSON.stringify(detail ?? {}),
      ip, userAgent, requestId,
    ],
  );
  return camelKeys(rows[0]);
}

export async function list(tenantId, filters = {}) {
  const {
    limit = 100,
    before = null,
    action = null,
    actorUserId = null,
    outcome = null,
    objectType = null,
    objectId = null,
  } = filters;

  const where = ['(tenant_id = $1 OR tenant_id IS NULL)'];
  const params = [tenantId];

  const add = (clause, value) => {
    params.push(value);
    where.push(clause.replaceAll('$N', '$' + params.length));
  };

  // Keyset pagination on id, because at is not unique under load.
  if (before !== null) add('id < $N', before);
  if (action) add('action = $N', action);
  if (actorUserId) add('actor_user_id = $N', actorUserId);
  if (outcome) add('outcome = $N', outcome);
  if (objectType) add('object_type = $N', objectType);
  if (objectId) add('object_id = $N', objectId);

  params.push(Math.min(Math.max(Number(limit) || 100, 1), 500));

  const { rows } = await query(
    `SELECT ${COLUMNS} FROM audit_log
      WHERE ${where.join(' AND ')}
      ORDER BY id DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map(camelKeys);
}

export async function countSince(tenantId, since) {
  const { rows } = await query(
    `SELECT count(*)::integer AS n FROM audit_log
      WHERE (tenant_id = $1 OR tenant_id IS NULL) AND at >= $2`,
    [tenantId, since],
  );
  return rows[0].n;
}
