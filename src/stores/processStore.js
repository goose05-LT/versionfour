// Processes: the Lindentech standard, and what each client does differently.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';

const TEMPLATE_COLUMNS = `
  id, tenant_id, key, name, summary, category, published_at, body,
  version, created_at, updated_at, deleted_at
`;

const TEMPLATE_STEP_COLUMNS = `
  id, tenant_id, template_id, position, title, detail, required,
  version, created_at, updated_at, deleted_at
`;

const CLIENT_PROCESS_COLUMNS = `
  id, tenant_id, client_id, template_id, name, summary,
  version, created_at, updated_at, deleted_at
`;

const CLIENT_STEP_COLUMNS = `
  id, tenant_id, client_process_id, template_step_id, action,
  position, title, detail, required, reason, decided_by, decided_at,
  version, created_at, updated_at, deleted_at
`;

// --- the standard ----------------------------------------------------------

export async function listTemplates(tenantId, { includeUnpublished = true } = {}) {
  const { rows } = await query(
    `SELECT t.${TEMPLATE_COLUMNS.trim().split(/\s*,\s*/).join(', t.')},
            (SELECT count(*)::integer FROM process_template_steps s
              WHERE s.template_id = t.id AND s.deleted_at IS NULL) AS step_count,
            (SELECT count(*)::integer FROM client_processes c
              WHERE c.template_id = t.id AND c.deleted_at IS NULL) AS client_count
       FROM process_templates t
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
        AND ($2::boolean OR t.published_at IS NOT NULL)
      ORDER BY t.category, lower(t.name)`,
    [tenantId, includeUnpublished],
  );
  return rows.map(camelKeys);
}

export async function findTemplate(tenantId, id) {
  const { rows } = await query(
    `SELECT ${TEMPLATE_COLUMNS} FROM process_templates
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function templateSteps(tenantId, templateId) {
  const { rows } = await query(
    `SELECT ${TEMPLATE_STEP_COLUMNS} FROM process_template_steps
      WHERE tenant_id = $1 AND template_id = $2 AND deleted_at IS NULL
      ORDER BY position`,
    [tenantId, templateId],
  );
  return rows.map(camelKeys);
}

export async function createTemplate(tenantId, { key, name, summary = null, category = 'general' }) {
  const { rows } = await query(
    `INSERT INTO process_templates (tenant_id, key, name, summary, category)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${TEMPLATE_COLUMNS}`,
    [tenantId, key, name, summary, category],
  );
  return camelKeys(rows[0]);
}

export async function updateTemplate(tenantId, id, version, patch) {
  const sets = [];
  const params = [tenantId, id, version];
  for (const field of ['name', 'summary', 'category']) {
    if (patch[field] === undefined) continue;
    params.push(patch[field]);
    sets.push(`${field} = $${params.length}`);
  }
  if (patch.published !== undefined) {
    sets.push(`published_at = ${patch.published ? 'now()' : 'NULL'}`);
  }
  if (sets.length === 0) return findTemplate(tenantId, id);

  const { rows } = await query(
    `UPDATE process_templates SET ${sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${TEMPLATE_COLUMNS}`,
    params,
  );
  if (rows.length === 0) {
    const current = await findTemplate(tenantId, id);
    if (!current) throw new NotFoundError('Process not found');
    throw new ConflictError('This process was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

export async function addTemplateStep(tenantId, templateId, { position, title, detail = null, required = true }) {
  const { rows } = await query(
    `INSERT INTO process_template_steps (tenant_id, template_id, position, title, detail, required)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${TEMPLATE_STEP_COLUMNS}`,
    [tenantId, templateId, position, title, detail, required],
  );
  return camelKeys(rows[0]);
}

export async function updateTemplateStep(tenantId, id, version, patch) {
  const sets = [];
  const params = [tenantId, id, version];
  for (const field of ['position', 'title', 'detail', 'required']) {
    if (patch[field] === undefined) continue;
    params.push(patch[field]);
    sets.push(`${field} = $${params.length}`);
  }
  if (sets.length === 0) return null;

  const { rows } = await query(
    `UPDATE process_template_steps SET ${sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${TEMPLATE_STEP_COLUMNS}`,
    params,
  );
  if (rows.length === 0) throw new ConflictError('This step was changed by somebody else. Reload and try again.');
  return camelKeys(rows[0]);
}

// Soft deleted, so a client decision that points at it is still readable
// rather than becoming a dangling reference.
export async function removeTemplateStep(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE process_template_steps SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (rows.length === 0) throw new ConflictError('This step was changed or is already gone');
  return true;
}

// Who is affected before somebody edits a standard step.
export async function clientDecisionsForTemplate(tenantId, templateId) {
  const { rows } = await query(
    `SELECT cp.id AS client_process_id, cp.client_id, cl.name AS client_name,
            s.template_step_id, s.action
       FROM client_processes cp
       JOIN clients cl ON cl.id = cp.client_id AND cl.deleted_at IS NULL
       LEFT JOIN client_process_steps s
         ON s.client_process_id = cp.id AND s.deleted_at IS NULL
      WHERE cp.tenant_id = $1 AND cp.template_id = $2 AND cp.deleted_at IS NULL`,
    [tenantId, templateId],
  );

  const byProcess = new Map();
  for (const row of rows.map(camelKeys)) {
    const existing = byProcess.get(row.clientProcessId) ?? {
      clientProcessId: row.clientProcessId,
      clientId: row.clientId,
      clientName: row.clientName,
      steps: [],
    };
    if (row.templateStepId) {
      existing.steps.push({ templateStepId: row.templateStepId, action: row.action });
    }
    byProcess.set(row.clientProcessId, existing);
  }
  return [...byProcess.values()];
}

// --- what a client does ----------------------------------------------------

export async function listClientProcesses(tenantId, clientId) {
  const { rows } = await query(
    `SELECT cp.${CLIENT_PROCESS_COLUMNS.trim().split(/\s*,\s*/).join(', cp.')},
            t.name AS template_name, t.key AS template_key, t.category,
            t.published_at AS template_published_at,
            (SELECT count(*)::integer FROM client_process_steps s
              WHERE s.client_process_id = cp.id AND s.deleted_at IS NULL) AS change_count
       FROM client_processes cp
       LEFT JOIN process_templates t ON t.id = cp.template_id AND t.deleted_at IS NULL
      WHERE cp.tenant_id = $1 AND cp.client_id = $2 AND cp.deleted_at IS NULL
      ORDER BY t.category NULLS LAST, lower(coalesce(cp.name, t.name))`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function findClientProcess(tenantId, id) {
  const { rows } = await query(
    `SELECT cp.${CLIENT_PROCESS_COLUMNS.trim().split(/\s*,\s*/).join(', cp.')},
            t.name AS template_name, t.key AS template_key, t.category,
            cl.name AS client_name
       FROM client_processes cp
       LEFT JOIN process_templates t ON t.id = cp.template_id AND t.deleted_at IS NULL
       JOIN clients cl ON cl.id = cp.client_id AND cl.deleted_at IS NULL
      WHERE cp.tenant_id = $1 AND cp.id = $2 AND cp.deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function clientSteps(tenantId, clientProcessId) {
  const { rows } = await query(
    `SELECT ${CLIENT_STEP_COLUMNS} FROM client_process_steps
      WHERE tenant_id = $1 AND client_process_id = $2 AND deleted_at IS NULL`,
    [tenantId, clientProcessId],
  );
  return rows.map(camelKeys);
}

export async function adoptTemplate(tenantId, clientId, templateId) {
  const { rows } = await query(
    `INSERT INTO client_processes (tenant_id, client_id, template_id)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING
     RETURNING ${CLIENT_PROCESS_COLUMNS}`,
    [tenantId, clientId, templateId],
  );
  if (rows.length > 0) return camelKeys(rows[0]);
  // Already adopted, which is not an error.
  const { rows: existing } = await query(
    `SELECT ${CLIENT_PROCESS_COLUMNS} FROM client_processes
      WHERE tenant_id = $1 AND client_id = $2 AND template_id = $3 AND deleted_at IS NULL`,
    [tenantId, clientId, templateId],
  );
  return camelKeys(existing[0]) ?? null;
}

export async function createClientProcess(tenantId, clientId, { name, summary = null }) {
  const { rows } = await query(
    `INSERT INTO client_processes (tenant_id, client_id, template_id, name, summary)
     VALUES ($1, $2, NULL, $3, $4)
     RETURNING ${CLIENT_PROCESS_COLUMNS}`,
    [tenantId, clientId, name, summary],
  );
  return camelKeys(rows[0]);
}

// An override, a removal or an extra step. Every one carries a reason,
// because a divergence nobody can explain later is worse than no divergence.
export async function decideStep(tenantId, clientProcessId, decision) {
  const {
    templateStepId = null, action, position = null,
    title = null, detail = null, required = null, reason, userId = null,
  } = decision;

  if (action === 'extra') {
    const { rows } = await query(
      `INSERT INTO client_process_steps
         (tenant_id, client_process_id, template_step_id, action, position,
          title, detail, required, reason, decided_by)
       VALUES ($1, $2, NULL, 'extra', $3, $4, $5, $6, $7, $8)
       RETURNING ${CLIENT_STEP_COLUMNS}`,
      [tenantId, clientProcessId, position, title, detail, required ?? true, reason, userId],
    );
    return camelKeys(rows[0]);
  }

  // One decision per standard step: two different answers about the same
  // step is not a state anybody can read.
  const { rows } = await query(
    `INSERT INTO client_process_steps
       (tenant_id, client_process_id, template_step_id, action,
        title, detail, required, reason, decided_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     -- The predicate has to match the partial index exactly, including the
     -- NOT NULL, or Postgres cannot work out which index is meant.
     ON CONFLICT (client_process_id, template_step_id)
       WHERE deleted_at IS NULL AND template_step_id IS NOT NULL
     DO UPDATE SET
       action = EXCLUDED.action, title = EXCLUDED.title, detail = EXCLUDED.detail,
       required = EXCLUDED.required, reason = EXCLUDED.reason,
       decided_by = EXCLUDED.decided_by, decided_at = now(),
       version = client_process_steps.version + 1, updated_at = now()
     RETURNING ${CLIENT_STEP_COLUMNS}`,
    [tenantId, clientProcessId, templateStepId, action, title, detail, required, reason, userId],
  );
  return camelKeys(rows[0]);
}

// Going back to the standard. The row goes, so the client inherits again.
export async function clearDecision(tenantId, clientProcessId, stepId) {
  const { rows } = await query(
    `UPDATE client_process_steps SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND client_process_id = $2 AND id = $3 AND deleted_at IS NULL
      RETURNING id, action, template_step_id`,
    [tenantId, clientProcessId, stepId],
  );
  if (rows.length === 0) throw new NotFoundError('That decision is not there');
  return camelKeys(rows[0]);
}

// --- runs ------------------------------------------------------------------

export async function startRun(tenantId, { clientId, clientProcessId, snapshot, label, userId }) {
  return tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO checklist_runs
         (tenant_id, client_id, client_process_id, steps_snapshot, label, started_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, tenant_id, client_id, client_process_id, steps_snapshot,
                 label, started_by, started_at, completed_at, abandoned_at, version`,
      [tenantId, clientId, clientProcessId, JSON.stringify(snapshot), label, userId],
    );
    const run = camelKeys(rows[0]);

    for (const step of snapshot) {
      await client.query(
        `INSERT INTO checklist_run_items (tenant_id, run_id, step_ref, position, title)
         VALUES ($1, $2, $3, $4, $5)`,
        [tenantId, run.id, step.ref, step.position, step.title],
      );
    }
    return run;
  });
}

export async function listRuns(tenantId, clientId, { limit = 20 } = {}) {
  const { rows } = await query(
    `SELECT r.id, r.client_process_id, r.label, r.started_at, r.completed_at,
            r.abandoned_at, r.steps_snapshot, r.version,
            u.name AS started_by_name,
            (SELECT count(*)::integer FROM checklist_run_items i
              WHERE i.run_id = r.id AND i.ticked_at IS NOT NULL) AS ticked,
            (SELECT count(*)::integer FROM checklist_run_items i
              WHERE i.run_id = r.id AND i.skipped_at IS NOT NULL) AS skipped
       FROM checklist_runs r
       LEFT JOIN users u ON u.id = r.started_by
      WHERE r.tenant_id = $1 AND r.client_id = $2 AND r.deleted_at IS NULL
      ORDER BY r.started_at DESC
      LIMIT $3`,
    [tenantId, clientId, limit],
  );
  return rows.map(camelKeys);
}

export async function findRun(tenantId, id) {
  const { rows } = await query(
    `SELECT r.id, r.tenant_id, r.client_id, r.client_process_id, r.steps_snapshot,
            r.label, r.started_by, r.started_at, r.completed_at, r.abandoned_at, r.version,
            cl.name AS client_name
       FROM checklist_runs r
       JOIN clients cl ON cl.id = r.client_id
      WHERE r.tenant_id = $1 AND r.id = $2 AND r.deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function runItems(tenantId, runId) {
  const { rows } = await query(
    `SELECT i.id, i.step_ref, i.position, i.title, i.ticked_at, i.ticked_by,
            i.skipped_at, i.skip_reason, i.note, i.version,
            u.name AS ticked_by_name
       FROM checklist_run_items i
       LEFT JOIN users u ON u.id = i.ticked_by
      WHERE i.tenant_id = $1 AND i.run_id = $2
      ORDER BY i.position`,
    [tenantId, runId],
  );
  return rows.map(camelKeys);
}

// Ticking, skipping with a reason, or putting it back to untouched.
export async function markItem(tenantId, runId, stepRef, { state, note = null, skipReason = null, userId = null }) {
  const sets = state === 'ticked'
    ? 'ticked_at = now(), ticked_by = $5, skipped_at = NULL, skip_reason = NULL'
    : state === 'skipped'
      ? 'ticked_at = NULL, ticked_by = $5, skipped_at = now(), skip_reason = $6'
      : 'ticked_at = NULL, ticked_by = NULL, skipped_at = NULL, skip_reason = NULL';

  const params = state === 'skipped'
    ? [tenantId, runId, stepRef, note, userId, skipReason]
    : [tenantId, runId, stepRef, note, userId];

  const { rows } = await query(
    `UPDATE checklist_run_items
        SET ${sets}, note = $4, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND run_id = $2 AND step_ref = $3
      RETURNING id, step_ref, ticked_at, skipped_at, skip_reason, note, version`,
    params,
  );
  if (rows.length === 0) throw new NotFoundError('That step is not in this run');
  return camelKeys(rows[0]);
}

export async function finishRun(tenantId, id, { abandoned = false } = {}) {
  const { rows } = await query(
    `UPDATE checklist_runs
        SET completed_at = CASE WHEN $3::boolean THEN NULL ELSE now() END,
            abandoned_at = CASE WHEN $3::boolean THEN now() ELSE NULL END,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id, completed_at, abandoned_at`,
    [tenantId, id, abandoned],
  );
  if (rows.length === 0) throw new NotFoundError('Run not found');
  return camelKeys(rows[0]);
}
