// Client onboarding: the roles, the template, and each run.
// The only place with SQL for any of them.

import {
  query, tx, camelKeys, said, blankToNull, noRowError, NotFoundError,
} from '../db.js';

const TEAM_COLUMNS = `
  id, tenant_id, key, name, description, position,
  version, created_at, updated_at, deleted_at
`;

const TEMPLATE_COLUMNS = `
  id, tenant_id, key, name, summary, published_at,
  version, created_at, updated_at, deleted_at
`;

const TEMPLATE_STEP_COLUMNS = `
  id, tenant_id, template_id, stage, position, title, detail, required,
  team_id, role_id, domain_id, process_template_id, standard_id,
  version, created_at, updated_at, deleted_at
`;

const RUN_COLUMNS = `
  id, tenant_id, client_id, template_id, name, status, owner_user_id,
  started_at, target_date, completed_at,
  version, created_at, updated_at, deleted_at
`;

const RUN_STEP_COLUMNS = `
  id, tenant_id, onboarding_id, template_step_id, stage, position, title,
  detail, required, team_id, role_id, domain_id, process_template_id, standard_id,
  state, note, assignee_user_id, settled_by, settled_at,
  version, created_at, updated_at, deleted_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// --- teams ------------------------------------------------------------------
//
// Read only here. Teams are a thing of their own now, created and edited
// through the accountability routes, because plans and standards name the
// same list and onboarding does not own it.

export async function listTeams(tenantId) {
  const { rows } = await query(
    `SELECT ${TEAM_COLUMNS} FROM teams
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY position, lower(name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// --- the template -----------------------------------------------------------

export async function listTemplates(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(TEMPLATE_COLUMNS, 't')},
            (SELECT count(*)::integer FROM onboarding_template_steps s
              WHERE s.template_id = t.id AND s.deleted_at IS NULL) AS step_count,
            (SELECT count(*)::integer FROM client_onboardings o
              WHERE o.template_id = t.id AND o.deleted_at IS NULL) AS run_count
       FROM onboarding_templates t
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
      ORDER BY lower(t.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function findTemplate(tenantId, id) {
  const { rows } = await query(
    `SELECT ${TEMPLATE_COLUMNS} FROM onboarding_templates
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function createTemplate(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO onboarding_templates (tenant_id, key, name, summary, published_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${TEMPLATE_COLUMNS}`,
    [tenantId, data.key, data.name, data.summary ?? null, data.published === false ? null : new Date()],
  );
  return camelKeys(rows[0]);
}

export async function templateSteps(tenantId, templateId) {
  const { rows } = await query(
    `SELECT ${prefixed(TEMPLATE_STEP_COLUMNS, 's')},
            t.name AS team_name, r.name AS role_name, d.name AS domain_name,
            p.name AS process_name, st.title AS standard_title
       FROM onboarding_template_steps s
       LEFT JOIN teams t ON t.id = s.team_id AND t.deleted_at IS NULL
       LEFT JOIN roles r ON r.id = s.role_id AND r.deleted_at IS NULL
       LEFT JOIN technology_domains d ON d.id = s.domain_id
       LEFT JOIN process_templates p ON p.id = s.process_template_id
       LEFT JOIN standards st ON st.id = s.standard_id
      WHERE s.tenant_id = $1 AND s.template_id = $2 AND s.deleted_at IS NULL
      ORDER BY s.position`,
    [tenantId, templateId],
  );
  return rows.map(camelKeys);
}

export async function addTemplateStep(tenantId, templateId, data) {
  const { rows } = await query(
    `INSERT INTO onboarding_template_steps
       (tenant_id, template_id, stage, position, title, detail, required,
        team_id, role_id, domain_id, process_template_id, standard_id)
     VALUES ($1, $2, $3,
             COALESCE($4, (SELECT COALESCE(max(position), 0) + 10
                             FROM onboarding_template_steps
                            WHERE template_id = $2 AND deleted_at IS NULL)),
             $5, $6, COALESCE($7, true), $8, $9, $10, $11, $12)
     RETURNING ${TEMPLATE_STEP_COLUMNS}`,
    [
      tenantId, templateId, data.stage ?? 'general', data.position ?? null,
      data.title, data.detail ?? null,
      data.required === undefined ? null : Boolean(data.required),
      data.teamId ?? null, data.roleId ?? null, data.domainId ?? null,
      data.processTemplateId ?? null, data.standardId ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function updateTemplateStep(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE onboarding_template_steps
        SET stage = COALESCE($4, stage),
            position = COALESCE($5, position),
            title = COALESCE($6, title),
            detail = CASE WHEN $16::boolean THEN $7 ELSE detail END,
            required = COALESCE($8, required),
            team_id = CASE WHEN $9::boolean THEN $10 ELSE team_id END,
            role_id = CASE WHEN $11::boolean THEN $12 ELSE role_id END,
            domain_id = CASE WHEN $17::boolean THEN $13 ELSE domain_id END,
            process_template_id = CASE WHEN $18::boolean THEN $14 ELSE process_template_id END,
            standard_id = CASE WHEN $19::boolean THEN $15 ELSE standard_id END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${TEMPLATE_STEP_COLUMNS}`,
    [
      tenantId, id, version, data.stage ?? null, data.position ?? null,
      data.title ?? null, blankToNull(data.detail ?? null),
      data.required === undefined ? null : Boolean(data.required),
      // Whose job it is can be cleared as well as set, and a team and a role
      // are two separate instructions. COALESCE cannot say "make this null".
      said(data, 'teamId'), data.teamId ?? null,
      said(data, 'roleId'), data.roleId ?? null,
      data.domainId ?? null,
      data.processTemplateId ?? null, data.standardId ?? null,
      // Everything a step can be emptied of: the note under the title, and
      // the three things it can point at.
      said(data, 'detail'), said(data, 'domainId'),
      said(data, 'processTemplateId'), said(data, 'standardId'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('onboarding_template_steps', tenantId, id, {
      thing: 'step', conflict: 'step changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

export async function removeTemplateStep(tenantId, id) {
  const { rows } = await query(
    `UPDATE onboarding_template_steps SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('step not found');
  return { ok: true };
}

// --- a run ------------------------------------------------------------------

export async function listRuns(tenantId, { clientId = null, status = null } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(RUN_COLUMNS, 'o')}, cl.name AS client_name,
            u.name AS owner_name, t.name AS template_name,
            (SELECT count(*)::integer FROM client_onboarding_steps s
              WHERE s.onboarding_id = o.id AND s.deleted_at IS NULL) AS step_count,
            (SELECT count(*)::integer FROM client_onboarding_steps s
              WHERE s.onboarding_id = o.id AND s.deleted_at IS NULL
                AND s.state IN ('done', 'skipped')) AS settled_count
       FROM client_onboardings o
       JOIN clients cl ON cl.id = o.client_id
       LEFT JOIN users u ON u.id = o.owner_user_id
       LEFT JOIN onboarding_templates t ON t.id = o.template_id
      WHERE o.tenant_id = $1 AND o.deleted_at IS NULL
        AND ($2::uuid IS NULL OR o.client_id = $2)
        AND ($3::text IS NULL OR o.status = $3)
      ORDER BY o.started_at DESC`,
    [tenantId, clientId, status],
  );
  return rows.map(camelKeys);
}

export async function findRun(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(RUN_COLUMNS, 'o')}, cl.name AS client_name,
            u.name AS owner_name, t.name AS template_name
       FROM client_onboardings o
       JOIN clients cl ON cl.id = o.client_id
       LEFT JOIN users u ON u.id = o.owner_user_id
       LEFT JOIN onboarding_templates t ON t.id = o.template_id
      WHERE o.tenant_id = $1 AND o.id = $2 AND o.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function runSteps(tenantId, onboardingId) {
  const { rows } = await query(
    `SELECT ${prefixed(RUN_STEP_COLUMNS, 's')},
            t.name AS team_name, r.name AS role_name, d.name AS domain_name,
            p.name AS process_name, st.title AS standard_title,
            a.name AS assignee_name, b.name AS settled_by_name
       FROM client_onboarding_steps s
       LEFT JOIN teams t ON t.id = s.team_id AND t.deleted_at IS NULL
       LEFT JOIN roles r ON r.id = s.role_id AND r.deleted_at IS NULL
       LEFT JOIN technology_domains d ON d.id = s.domain_id
       LEFT JOIN process_templates p ON p.id = s.process_template_id
       LEFT JOIN standards st ON st.id = s.standard_id
       LEFT JOIN users a ON a.id = s.assignee_user_id
       LEFT JOIN users b ON b.id = s.settled_by
      WHERE s.tenant_id = $1 AND s.onboarding_id = $2 AND s.deleted_at IS NULL
      ORDER BY s.position`,
    [tenantId, onboardingId],
  );
  return rows.map(camelKeys);
}

// Start a run. The steps are written here, as a snapshot, which is what
// stops a template edit halfway through changing what somebody signed off.
export async function startRun(tenantId, data, steps) {
  return tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO client_onboardings
         (tenant_id, client_id, template_id, name, owner_user_id, target_date)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${RUN_COLUMNS}`,
      [
        tenantId, data.clientId, data.templateId ?? null, data.name,
        data.ownerUserId ?? null, data.targetDate ?? null,
      ],
    );
    const run = camelKeys(rows[0]);

    for (const step of steps) {
      await client.query(
        `INSERT INTO client_onboarding_steps
           (tenant_id, onboarding_id, template_step_id, stage, position, title,
            detail, required, team_id, role_id, domain_id, process_template_id, standard_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          tenantId, run.id, step.templateStepId ?? null, step.stage,
          step.position, step.title, step.detail ?? null, step.required !== false,
          step.teamId ?? null, step.roleId ?? null, step.domainId ?? null,
          step.processTemplateId ?? null, step.standardId ?? null,
        ],
      );
    }

    return run;
  });
}

// Which client a step belongs to. A step's url says nothing about the
// run it is on or the client that run is for, and entitlement is
// checked against the client, so something has to say which one.
export async function stepOwner(tenantId, stepId) {
  const { rows } = await query(
    `SELECT s.id, s.onboarding_id, o.client_id
       FROM client_onboarding_steps s
       JOIN client_onboardings o ON o.id = s.onboarding_id
      WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL`,
    [tenantId, stepId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function settleStep(tenantId, stepId, data, version) {
  const { rows } = await query(
    `UPDATE client_onboarding_steps
        SET state = $4,
            note = $5,
            assignee_user_id = CASE WHEN $8::boolean THEN $6 ELSE assignee_user_id END,
            settled_by = CASE WHEN $4 IN ('done', 'skipped') THEN $7::uuid ELSE NULL END,
            settled_at = CASE WHEN $4 IN ('done', 'skipped') THEN now() ELSE NULL END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${RUN_STEP_COLUMNS}`,
    [
      tenantId, stepId, version, data.state, data.note ?? null,
      data.assigneeUserId ?? null, data.settledBy ?? null,
      said(data, 'assigneeUserId'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('client_onboarding_steps', tenantId, stepId, {
      thing: 'step', conflict: 'step changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

export async function addRunStep(tenantId, onboardingId, data) {
  const { rows } = await query(
    `INSERT INTO client_onboarding_steps
       (tenant_id, onboarding_id, stage, position, title, detail, required,
        team_id, role_id, domain_id)
     VALUES ($1, $2, $3,
             COALESCE($4, (SELECT COALESCE(max(position), 0) + 1
                             FROM client_onboarding_steps
                            WHERE onboarding_id = $2 AND deleted_at IS NULL)),
             $5, $6, COALESCE($7, true), $8, $9, $10)
     RETURNING ${RUN_STEP_COLUMNS}`,
    [
      tenantId, onboardingId, data.stage ?? 'general', data.position ?? null,
      data.title, data.detail ?? null,
      data.required === undefined ? null : Boolean(data.required),
      data.teamId ?? null, data.roleId ?? null, data.domainId ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function finishRun(tenantId, id, status, version) {
  const { rows } = await query(
    `UPDATE client_onboardings
        SET status = $4,
            completed_at = CASE WHEN $4 = 'in_progress' THEN NULL ELSE now() END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${RUN_COLUMNS}`,
    [tenantId, id, version, status],
  );
  if (!rows[0]) {
    throw await noRowError('client_onboardings', tenantId, id, {
      thing: 'onboarding', conflict: 'onboarding changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}
