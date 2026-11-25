// huntress_coverage: what Huntress says about a client. The only place
// with SQL for that table.
//
// Two writers, because there are two calls and they answer two different
// questions. recordSummary writes what the cheap list call knows for
// every client; recordUsage writes what the per organisation call knows
// about one.
//
// Neither ever writes a zero where it means "not read". Every count
// column is nullable and none has a default, which is the whole reason
// the table looks the way it does.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, org_id, org_name,
  agents_count, sat_learner_count, billable_identity_count, log_sources_count,
  summary_fetched_at,
  products, unresponsive_agents_count, outdated_agents_count,
  isolated_agents_count, usage, usage_fetched_at,
  agents, agents_fetched_at,
  last_error, version, created_at, updated_at
`;

export async function listForTenant(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM huntress_coverage
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function findForClient(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM huntress_coverage
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// From GET /v1/organizations. Touches only the summary columns, so a
// detail reading taken five minutes ago is not wiped by the next quick
// pass. The two halves of the row age independently and each says so.
export async function recordSummary(tenantId, { clientId, orgId, orgName, summary }) {
  const { rows } = await query(
    `INSERT INTO huntress_coverage
       (tenant_id, client_id, org_id, org_name,
        agents_count, sat_learner_count, billable_identity_count, log_sources_count,
        summary_fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (tenant_id, client_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       org_id = EXCLUDED.org_id,
       org_name = EXCLUDED.org_name,
       agents_count = EXCLUDED.agents_count,
       sat_learner_count = EXCLUDED.sat_learner_count,
       billable_identity_count = EXCLUDED.billable_identity_count,
       log_sources_count = EXCLUDED.log_sources_count,
       summary_fetched_at = now(),
       last_error = NULL,
       version = huntress_coverage.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, clientId, String(orgId), orgName ?? null,
      summary?.agentsCount ?? null,
      summary?.satLearnerCount ?? null,
      summary?.billableIdentityCount ?? null,
      summary?.logSourcesCount ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// From GET /v1/organizations/{id}. `products` is the statement that
// matters and is written as an array even when it is empty, because an
// empty array is Huntress saying none and NULL is nobody having asked.
export async function recordUsage(tenantId, { clientId, orgId, orgName, usage }) {
  const { rows } = await query(
    `INSERT INTO huntress_coverage
       (tenant_id, client_id, org_id, org_name,
        products, unresponsive_agents_count, outdated_agents_count,
        isolated_agents_count, usage, usage_fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (tenant_id, client_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       org_id = EXCLUDED.org_id,
       org_name = COALESCE(EXCLUDED.org_name, huntress_coverage.org_name),
       products = EXCLUDED.products,
       unresponsive_agents_count = EXCLUDED.unresponsive_agents_count,
       outdated_agents_count = EXCLUDED.outdated_agents_count,
       isolated_agents_count = EXCLUDED.isolated_agents_count,
       usage = EXCLUDED.usage,
       usage_fetched_at = now(),
       last_error = NULL,
       version = huntress_coverage.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      tenantId, clientId, String(orgId), orgName ?? null,
      usage?.products ?? null,
      usage?.health?.unresponsiveAgents ?? null,
      usage?.health?.outdatedAgents ?? null,
      usage?.health?.isolatedAgents ?? null,
      usage ? JSON.stringify(usage) : null,
    ],
  );
  return camelKeys(rows[0]);
}

// A fetch that failed. The reading is left exactly as it was and the
// error is recorded beside it, so a four day old row says why it is four
// days old rather than just looking neglected.
export async function recordError(tenantId, clientId, message) {
  const { rowCount } = await query(
    `UPDATE huntress_coverage
        SET last_error = $3, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientId, String(message).slice(0, 500)],
  );
  return rowCount;
}

// A client that is no longer joined to Huntress keeps no coverage row:
// leaving one would have the Security section answering from a reading
// taken about an organisation this client is not joined to any more.
export async function forget(tenantId, clientId) {
  const { rowCount } = await query(
    `UPDATE huntress_coverage SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rowCount;
}

// The per machine detail, from the agent sweep.
//
// Written apart from the usage reading because they are two different
// reads with two different ages. A row can have last night's agent
// list and last week's product usage, and the screen should be able
// to say so rather than dating both by whichever ran last.
export async function recordAgents(tenantId, { clientId, orgId, orgName, agents }) {
  const { rows } = await query(
    `INSERT INTO huntress_coverage
       (tenant_id, client_id, org_id, org_name, agents, agents_fetched_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (tenant_id, client_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       org_id = EXCLUDED.org_id,
       org_name = COALESCE(EXCLUDED.org_name, huntress_coverage.org_name),
       agents = EXCLUDED.agents,
       agents_fetched_at = now(),
       version = huntress_coverage.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [tenantId, clientId, String(orgId), orgName ?? null, JSON.stringify(agents ?? [])],
  );
  return camelKeys(rows[0]);
}
