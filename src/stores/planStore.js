// Plans, the feature matrix, and which plans a client holds.
// The only place with SQL for any of them.

import {
  query, tx, camelKeys, said, blankToNull, noRowError, NotFoundError,
} from '../db.js';
// Links live in one table for every subject now.
import * as linkStore from './linkStore.js';

const PLAN_COLUMNS = `
  id, tenant_id, key, name, summary, audience, position, retired_at,
  plan_group_id, version, created_at, updated_at, deleted_at
`;

const PLAN_GROUP_COLUMNS = `
  id, tenant_id, key, name, description, position,
  version, created_at, updated_at, deleted_at
`;

const GROUP_COLUMNS = `
  id, tenant_id, name, description, domain_id, position,
  version, created_at, updated_at, deleted_at
`;

const FEATURE_COLUMNS = `
  id, tenant_id, group_id, domain_id, key, name, description, standard_id,
  body, position, version, created_at, updated_at, deleted_at
`;

const VALUE_COLUMNS = `
  id, tenant_id, plan_id, feature_id, included, detail, cadence, grace_days,
  version, created_at, updated_at, deleted_at
`;

const CLIENT_PLAN_COLUMNS = `
  id, tenant_id, client_id, plan_id, started_on, ended_on, note, source,
  version, created_at, updated_at, deleted_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// --- plans ------------------------------------------------------------------

// scope: 'current' (not archived), 'archived', or 'all'.
// An archived plan keeps its own inclusions and its own cells, so a legacy
// matrix stays readable forever. It just stops standing beside the plans
// Lindentech actually sells today.
export async function listPlans(tenantId, { scope = 'all', groupId = null } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(PLAN_COLUMNS, 'p')}, g.name AS plan_group_name, g.position AS plan_group_position,
            (SELECT count(*)::integer FROM client_plans c
              WHERE c.plan_id = p.id AND c.deleted_at IS NULL AND c.ended_on IS NULL) AS client_count
       FROM plans p
       LEFT JOIN plan_groups g ON g.id = p.plan_group_id AND g.deleted_at IS NULL
      WHERE p.tenant_id = $1 AND p.deleted_at IS NULL
        AND ($2 = 'all'
             OR ($2 = 'current' AND p.retired_at IS NULL)
             OR ($2 = 'archived' AND p.retired_at IS NOT NULL))
        AND ($3::text IS NULL
             OR ($3 = 'none' AND p.plan_group_id IS NULL)
             OR p.plan_group_id::text = $3)
      ORDER BY g.position NULLS LAST, p.position, lower(p.name)`,
    [tenantId, scope, groupId],
  );
  return rows.map(camelKeys);
}

// --- plan groups ------------------------------------------------------------

export async function listPlanGroups(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(PLAN_GROUP_COLUMNS, 'g')},
            (SELECT count(*)::integer FROM plans p
              WHERE p.plan_group_id = g.id AND p.deleted_at IS NULL) AS plan_count
       FROM plan_groups g
      WHERE g.tenant_id = $1 AND g.deleted_at IS NULL
      ORDER BY g.position, lower(g.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function createPlanGroup(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO plan_groups (tenant_id, key, name, description, position)
     VALUES ($1, $2, $3, $4,
             COALESCE($5, (SELECT COALESCE(max(position), 0) + 10
                             FROM plan_groups WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${PLAN_GROUP_COLUMNS}`,
    [tenantId, data.key, data.name, data.description ?? null, data.position ?? null],
  );
  return camelKeys(rows[0]);
}

export async function updatePlanGroup(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE plan_groups
        SET name = COALESCE($4, name),
            description = CASE WHEN $7::boolean THEN $5 ELSE description END,
            position = COALESCE($6, position),
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${PLAN_GROUP_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null, blankToNull(data.description ?? null),
      data.position ?? null, said(data, 'description'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('plan_groups', tenantId, id, {
      thing: 'plan group', conflict: 'plan group changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// Deleting a group does not delete the plans in it. They come back as
// ungrouped, where they are visible and can be refiled.
export async function deletePlanGroup(tenantId, id) {
  return tx(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE plans SET plan_group_id = NULL, updated_at = now()
        WHERE tenant_id = $1 AND plan_group_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    const { rows } = await client.query(
      `UPDATE plan_groups SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('plan group not found');
    return { ok: true, ungrouped: rowCount };
  });
}

export async function findPlan(tenantId, id) {
  const { rows } = await query(
    `SELECT ${PLAN_COLUMNS} FROM plans
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function createPlan(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO plans (tenant_id, key, name, summary, audience, plan_group_id, position)
     VALUES ($1, $2, $3, $4, $5, $6,
             COALESCE($7, (SELECT COALESCE(max(position), 0) + 10
                             FROM plans WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${PLAN_COLUMNS}`,
    [
      tenantId, data.key, data.name, data.summary ?? null, data.audience ?? null,
      data.planGroupId ?? null, data.position ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function updatePlan(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE plans
        SET name = COALESCE($4, name),
            summary = CASE WHEN $11::boolean THEN $5 ELSE summary END,
            audience = CASE WHEN $12::boolean THEN $6 ELSE audience END,
            position = COALESCE($7, position),
            retired_at = CASE WHEN $8::boolean IS NULL THEN retired_at
                              WHEN $8::boolean THEN COALESCE(retired_at, now())
                              ELSE NULL END,
            plan_group_id = CASE WHEN $10::boolean THEN $9::uuid
                                 ELSE COALESCE($9::uuid, plan_group_id) END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${PLAN_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null, blankToNull(data.summary ?? null),
      blankToNull(data.audience ?? null), data.position ?? null,
      data.retired === undefined ? null : Boolean(data.retired),
      data.planGroupId ?? null,
      // Moving a plan to Ungrouped means setting null on purpose, which
      // COALESCE alone cannot tell from "leave it as it is".
      data.planGroupId === null && Object.prototype.hasOwnProperty.call(data, 'planGroupId'),
      said(data, 'summary'), said(data, 'audience'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('plans', tenantId, id, {
      thing: 'plan', conflict: 'plan changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

export async function deletePlan(tenantId, id) {
  return tx(async (client) => {
    const { rows: held } = await client.query(
      `SELECT count(*)::integer AS n FROM client_plans
        WHERE tenant_id = $1 AND plan_id = $2 AND deleted_at IS NULL AND ended_on IS NULL`,
      [tenantId, id],
    );
    if (held[0].n > 0) {
      const err = new Error(`${held[0].n} clients are on this plan. Retire it instead.`);
      err.status = 409;
      throw err;
    }
    const { rows } = await client.query(
      `UPDATE plans SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('plan not found');
    return { ok: true };
  });
}

// --- the matrix -------------------------------------------------------------

export async function listGroups(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(GROUP_COLUMNS, 'g')}, d.name AS domain_name, d.key AS domain_key
       FROM plan_feature_groups g
       LEFT JOIN technology_domains d ON d.id = g.domain_id
      WHERE g.tenant_id = $1 AND g.deleted_at IS NULL
      ORDER BY g.position, lower(g.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function createGroup(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO plan_feature_groups (tenant_id, name, description, domain_id, position)
     VALUES ($1, $2, $3, $4,
             COALESCE($5, (SELECT COALESCE(max(position), 0) + 10
                             FROM plan_feature_groups
                            WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${GROUP_COLUMNS}`,
    [tenantId, data.name, data.description ?? null, data.domainId ?? null, data.position ?? null],
  );
  return camelKeys(rows[0]);
}

export async function findGroup(tenantId, id) {
  const { rows } = await query(
    `SELECT ${GROUP_COLUMNS} FROM plan_feature_groups
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function updateGroup(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE plan_feature_groups
        SET name = COALESCE($4, name),
            description = CASE WHEN $8::boolean THEN $5 ELSE description END,
            domain_id = CASE WHEN $9::boolean THEN $6 ELSE domain_id END,
            position = COALESCE($7, position),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${GROUP_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null, blankToNull(data.description ?? null),
      data.domainId ?? null, data.position ?? null,
      said(data, 'description'), said(data, 'domainId'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('plan_feature_groups', tenantId, id, {
      thing: 'band', conflict: 'band changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// Deleting a band does not delete what is in it. The inclusions come back
// as ungrouped, where they are visible and can be refiled, rather than
// disappearing with the band somebody tidied away.
export async function deleteGroup(tenantId, id) {
  return tx(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE plan_features SET group_id = NULL, updated_at = now()
        WHERE tenant_id = $1 AND group_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    const { rows } = await client.query(
      `UPDATE plan_feature_groups SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('band not found');
    return { ok: true, ungrouped: rowCount };
  });
}

export async function listFeatures(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(FEATURE_COLUMNS, 'f')},
            g.name AS group_name, d.name AS domain_name, s.title AS standard_title
       FROM plan_features f
       LEFT JOIN plan_feature_groups g ON g.id = f.group_id
       LEFT JOIN technology_domains d ON d.id = f.domain_id
       LEFT JOIN standards s ON s.id = f.standard_id
      WHERE f.tenant_id = $1 AND f.deleted_at IS NULL
      ORDER BY g.position NULLS LAST, f.position, lower(f.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function findFeature(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(FEATURE_COLUMNS, 'f')},
            g.name AS group_name, d.name AS domain_name, s.title AS standard_title
       FROM plan_features f
       LEFT JOIN plan_feature_groups g ON g.id = f.group_id
       LEFT JOIN technology_domains d ON d.id = f.domain_id
       LEFT JOIN standards s ON s.id = f.standard_id
      WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function createFeature(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO plan_features
       (tenant_id, group_id, domain_id, key, name, description, standard_id, body, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::jsonb, '{}'::jsonb),
             COALESCE($9, (SELECT COALESCE(max(position), 0) + 10
                             FROM plan_features
                            WHERE tenant_id = $1 AND deleted_at IS NULL
                              AND group_id IS NOT DISTINCT FROM $2)))
     RETURNING ${FEATURE_COLUMNS}`,
    [
      tenantId, data.groupId ?? null, data.domainId ?? null, data.key,
      data.name, data.description ?? null, data.standardId ?? null,
      data.body ? JSON.stringify(data.body) : null, data.position ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function updateFeature(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE plan_features
        SET group_id = CASE WHEN $10::boolean THEN $4::uuid ELSE COALESCE($4::uuid, group_id) END,
            domain_id = CASE WHEN $12::boolean THEN $5 ELSE domain_id END,
            name = COALESCE($6, name),
            description = CASE WHEN $13::boolean THEN $7 ELSE description END,
            standard_id = CASE WHEN $14::boolean THEN $8 ELSE standard_id END,
            position = COALESCE($9, position),
            body = COALESCE($11::jsonb, body),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${FEATURE_COLUMNS}`,
    [
      tenantId, id, version, data.groupId ?? null, data.domainId ?? null,
      data.name ?? null, blankToNull(data.description ?? null), data.standardId ?? null,
      data.position ?? null,
      // Moving an inclusion to Ungrouped means setting null on purpose, which
      // COALESCE alone cannot tell apart from "not changing it".
      data.groupId === null && Object.prototype.hasOwnProperty.call(data, 'groupId'),
      data.body ? JSON.stringify(data.body) : null,
      said(data, 'domainId'), said(data, 'description'), said(data, 'standardId'),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('plan_features', tenantId, id, {
      thing: 'inclusion', conflict: 'inclusion changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

export async function deleteFeature(tenantId, id) {
  return tx(async (client) => {
    await client.query(
      `UPDATE plan_feature_values SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND feature_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    const { rows } = await client.query(
      `UPDATE plan_features SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('feature not found');
    return { ok: true };
  });
}

// --- which plan groups an inclusion appears on ------------------------------

export async function listFeatureScopes(tenantId) {
  const { rows } = await query(
    `SELECT feature_id, plan_group_id FROM plan_feature_scope
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function scopesForFeature(tenantId, featureId) {
  const { rows } = await query(
    `SELECT s.plan_group_id, g.name AS plan_group_name, g.position
       FROM plan_feature_scope s
       JOIN plan_groups g ON g.id = s.plan_group_id AND g.deleted_at IS NULL
      WHERE s.tenant_id = $1 AND s.feature_id = $2 AND s.deleted_at IS NULL
      ORDER BY g.position`,
    [tenantId, featureId],
  );
  return rows.map(camelKeys);
}

// Replace the whole set in one go. An inclusion with no groups is one nobody
// has filed, which shows everywhere rather than nowhere.
export async function setFeatureScopes(tenantId, featureId, planGroupIds = []) {
  return tx(async (client) => {
    await client.query(
      `UPDATE plan_feature_scope SET deleted_at = now()
        WHERE tenant_id = $1 AND feature_id = $2 AND deleted_at IS NULL
          AND NOT (plan_group_id = ANY($3::uuid[]))`,
      [tenantId, featureId, planGroupIds],
    );
    for (const planGroupId of planGroupIds) {
      await client.query(
        `INSERT INTO plan_feature_scope (tenant_id, feature_id, plan_group_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (feature_id, plan_group_id) WHERE deleted_at IS NULL
         DO NOTHING`,
        [tenantId, featureId, planGroupId],
      );
    }
    return { ok: true, groups: planGroupIds.length };
  });
}

export async function listValues(tenantId) {
  const { rows } = await query(
    `SELECT ${VALUE_COLUMNS} FROM plan_feature_values
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// Set one cell. Clearing it back to undecided is a delete, not a cross,
// because undecided and excluded are different answers.
export async function setValue(tenantId, planId, featureId, data) {
  if (data.included === null || data.included === undefined || data.included === '') {
    await query(
      `UPDATE plan_feature_values SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND plan_id = $2 AND feature_id = $3 AND deleted_at IS NULL`,
      [tenantId, planId, featureId],
    );
    return null;
  }

  const { rows } = await query(
    `INSERT INTO plan_feature_values
       (tenant_id, plan_id, feature_id, included, detail, cadence, grace_days)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (plan_id, feature_id) WHERE deleted_at IS NULL
     DO UPDATE SET included = EXCLUDED.included,
                   detail = EXCLUDED.detail,
                   cadence = EXCLUDED.cadence,
                   grace_days = EXCLUDED.grace_days,
                   version = plan_feature_values.version + 1,
                   updated_at = now()
     RETURNING ${VALUE_COLUMNS}`,
    [
      tenantId, planId, featureId, data.included, data.detail ?? null,
      blankToNull(data.cadence) ?? null,
      // Null means use the default grace for the cadence. Zero is a real
      // answer and means none, so this cannot collapse to `|| null`.
      data.graceDays === null || data.graceDays === undefined || data.graceDays === ''
        ? null
        : Number(data.graceDays),
    ],
  );
  return camelKeys(rows[0]);
}

// An inclusion's links are rows in subject_links like everything else's.
// `featureId` stays in these signatures so the routes, the service and the
// screen did not have to change when the table did.
export async function listFeatureLinks(tenantId) {
  const rows = await linkStore.listForType(tenantId, 'plan_feature');
  // The matrix keys them by feature, and did so before this moved.
  return rows.map((row) => ({ ...row, featureId: row.subjectId }));
}

export async function listLinksForFeature(tenantId, featureId) {
  const rows = await linkStore.listFor(tenantId, 'plan_feature', featureId);
  return rows.map((row) => ({ ...row, featureId: row.subjectId }));
}

export async function removeFeatureLink(tenantId, id) {
  return linkStore.remove(tenantId, id);
}

export async function addFeatureLink(tenantId, featureId, data) {
  return linkStore.add(tenantId, { ...data, subjectType: 'plan_feature', subjectId: featureId });
}

// --- which plans a client holds ---------------------------------------------

export async function listClientPlans(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${prefixed(CLIENT_PLAN_COLUMNS, 'c')}, p.name AS plan_name, p.key AS plan_key
       FROM client_plans c
       JOIN plans p ON p.id = c.plan_id
      WHERE c.tenant_id = $1 AND c.client_id = $2 AND c.deleted_at IS NULL
      ORDER BY c.ended_on NULLS FIRST, p.position`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function addClientPlan(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO client_plans (tenant_id, client_id, plan_id, started_on, note, source)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'manual'))
     ON CONFLICT (client_id, plan_id) WHERE deleted_at IS NULL AND ended_on IS NULL
     DO UPDATE SET started_on = EXCLUDED.started_on,
                   note = EXCLUDED.note,
                   version = client_plans.version + 1,
                   updated_at = now()
     RETURNING ${CLIENT_PLAN_COLUMNS}`,
    [
      tenantId, data.clientId, data.planId, data.startedOn ?? null,
      data.note ?? null, data.source ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// Put many clients on one plan in a single transaction, and say what actually
// changed. A client already on it is left alone rather than counted as a
// change, because a bulk apply that reports work it did not do is worse than
// one that does nothing.
export async function bulkAddClientPlans(tenantId, planId, clientIds, { source = 'bulk', note = null } = {}) {
  if (!clientIds.length) return { added: 0, alreadyOn: 0, clients: [] };

  return tx(async (client) => {
    const { rows: already } = await client.query(
      `SELECT client_id FROM client_plans
        WHERE tenant_id = $1 AND plan_id = $2 AND client_id = ANY($3::uuid[])
          AND deleted_at IS NULL AND ended_on IS NULL`,
      [tenantId, planId, clientIds],
    );
    const have = new Set(already.map((r) => String(r.client_id)));
    const toAdd = clientIds.filter((id) => !have.has(String(id)));

    if (toAdd.length) {
      await client.query(
        `INSERT INTO client_plans (tenant_id, client_id, plan_id, source, note)
         SELECT $1, unnest($2::uuid[]), $3, $4, $5`,
        [tenantId, toAdd, planId, source, note],
      );
    }

    return { added: toAdd.length, alreadyOn: have.size, clients: toAdd };
  });
}

// --- Halo agreement mappings ------------------------------------------------

const MAPPING_COLUMNS = `
  id, tenant_id, plan_id, provider, type_key, type_name,
  subtype_key, subtype_name, label,
  auto_apply, created_by, version, created_at, updated_at, deleted_at
`;

export async function listAgreementMappings(tenantId, provider = null) {
  const { rows } = await query(
    `SELECT ${prefixed(MAPPING_COLUMNS, 'm')}, p.name AS plan_name, p.retired_at AS plan_retired_at
       FROM plan_agreement_mappings m
       JOIN plans p ON p.id = m.plan_id
      WHERE m.tenant_id = $1 AND m.deleted_at IS NULL
        AND ($2::text IS NULL OR m.provider = $2)
      ORDER BY m.provider, m.type_key NULLS FIRST, m.subtype_key NULLS FIRST`,
    [tenantId, provider],
  );
  return rows.map(camelKeys);
}

// The key is the provider and the pair of its own ids, never the names. A
// subtype renamed in the PSA keeps its mapping; a subtype that is genuinely
// a different one does not inherit somebody else's plan.
export async function setAgreementMapping(tenantId, data) {
  const text = (value) => (
    value === null || value === undefined || value === '' ? null : String(value)
  );
  const { rows } = await query(
    `INSERT INTO plan_agreement_mappings
       (tenant_id, plan_id, provider, type_key, type_name,
        subtype_key, subtype_name, label, auto_apply, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, false), $10)
     ON CONFLICT (tenant_id, provider,
                  COALESCE(type_key, '~none~'), COALESCE(subtype_key, '~none~'))
       WHERE deleted_at IS NULL
     DO UPDATE SET plan_id = EXCLUDED.plan_id,
                   type_name = EXCLUDED.type_name,
                   subtype_name = EXCLUDED.subtype_name,
                   label = EXCLUDED.label,
                   auto_apply = EXCLUDED.auto_apply,
                   version = plan_agreement_mappings.version + 1,
                   updated_at = now()
     RETURNING ${MAPPING_COLUMNS}`,
    [
      tenantId, data.planId, data.provider,
      text(data.typeKey), data.typeName ?? null,
      text(data.subtypeKey), data.subtypeName ?? null,
      data.label ?? null, data.autoApply ?? null, data.createdBy ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function removeAgreementMapping(tenantId, id) {
  const { rows } = await query(
    `UPDATE plan_agreement_mappings SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('mapping not found');
  return { ok: true };
}

// --- what a client gets on top of their plan --------------------------------

const CLIENT_INCLUSION_COLUMNS = `
  id, tenant_id, client_id, feature_id, included, reason, note,
  decided_by, decided_at, version, created_at, updated_at, deleted_at
`;

export async function listClientInclusions(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${prefixed(CLIENT_INCLUSION_COLUMNS, 'c')}, u.name AS decided_by_name,
            f.name AS feature_name
       FROM client_inclusions c
       JOIN plan_features f ON f.id = c.feature_id
       LEFT JOIN users u ON u.id = c.decided_by
      WHERE c.tenant_id = $1 AND c.client_id = $2 AND c.deleted_at IS NULL
        AND f.deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function setClientInclusion(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO client_inclusions
       (tenant_id, client_id, feature_id, included, reason, note, decided_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (client_id, feature_id) WHERE deleted_at IS NULL
     DO UPDATE SET included = EXCLUDED.included,
                   reason = EXCLUDED.reason,
                   note = EXCLUDED.note,
                   decided_by = EXCLUDED.decided_by,
                   decided_at = now(),
                   version = client_inclusions.version + 1,
                   updated_at = now()
     RETURNING ${CLIENT_INCLUSION_COLUMNS}`,
    [
      tenantId, data.clientId, data.featureId, data.included,
      data.reason, data.note ?? null, data.decidedBy ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function clearClientInclusion(tenantId, clientId, featureId) {
  const { rows } = await query(
    `UPDATE client_inclusions SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND feature_id = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, clientId, featureId],
  );
  if (!rows[0]) throw new NotFoundError('override not found');
  return { ok: true };
}

// Every client who differs on this inclusion, so a change to the matrix can
// say who it will not reach.
export async function clientsOverriding(tenantId, featureId) {
  const { rows } = await query(
    `SELECT c.client_id, c.included, c.reason, cl.name AS client_name
       FROM client_inclusions c
       JOIN clients cl ON cl.id = c.client_id
      WHERE c.tenant_id = $1 AND c.feature_id = $2 AND c.deleted_at IS NULL
        AND cl.deleted_at IS NULL
      ORDER BY lower(cl.name)`,
    [tenantId, featureId],
  );
  return rows.map(camelKeys);
}

// Which of these clients already hold this plan. Read only, so a preview can
// say what it would do without doing any of it.
export async function clientsAlreadyOnPlan(tenantId, planId, clientIds) {
  if (!clientIds.length) return [];
  const { rows } = await query(
    `SELECT client_id FROM client_plans
      WHERE tenant_id = $1 AND plan_id = $2 AND client_id = ANY($3::uuid[])
        AND deleted_at IS NULL AND ended_on IS NULL`,
    [tenantId, planId, clientIds],
  );
  return rows.map((r) => r.client_id);
}

// What these clients are already on, whatever plan that is and however it
// got there. Hand-written beats imported, so an import has to be able to see
// a plan somebody chose before it adds a second one next to it.
export async function livePlansFor(tenantId, clientIds) {
  if (!clientIds.length) return [];
  const { rows } = await query(
    `SELECT cp.client_id, cp.plan_id, cp.source, c.name AS client_name, p.name AS plan_name
       FROM client_plans cp
       JOIN clients c ON c.id = cp.client_id
       JOIN plans p ON p.id = cp.plan_id
      WHERE cp.tenant_id = $1 AND cp.client_id = ANY($2::uuid[])
        AND cp.deleted_at IS NULL AND cp.ended_on IS NULL`,
    [tenantId, clientIds],
  );
  return rows.map(camelKeys);
}

// Which clients an agreement can point at, asked of whichever system the
// agreement came from.
//
// Halo is the one the client spine is imported from, so its id is a column
// on `clients`. Every other provider links through `client_links`, which is
// the general seam and is text on both sides. `externalId` comes back as
// text either way, so a caller can key a Map without knowing which it was.
export async function clientsByExternalId(tenantId, provider, externalIds) {
  const ids = [...new Set(externalIds.map(String).filter(Boolean))];
  if (!ids.length) return [];

  if (provider === 'halo') {
    const numeric = ids.filter((id) => /^\d+$/.test(id));
    if (!numeric.length) return [];
    const { rows } = await query(
      `SELECT id, name, halo_id::text AS external_id FROM clients
        WHERE tenant_id = $1 AND halo_id = ANY($2::integer[]) AND deleted_at IS NULL`,
      [tenantId, numeric],
    );
    return rows.map(camelKeys);
  }

  const { rows } = await query(
    `SELECT c.id, c.name, l.external_id
       FROM client_links l
       JOIN clients c ON c.id = l.client_id AND c.deleted_at IS NULL
      WHERE l.tenant_id = $1 AND l.source = $2
        AND l.external_id = ANY($3::text[]) AND l.deleted_at IS NULL`,
    [tenantId, provider, ids],
  );
  return rows.map(camelKeys);
}

// One client plan, so a route can find out whose it is before it
// changes it. Entitlement is checked against the client, which means
// something has to say which client that is first.
export async function findClientPlan(tenantId, id) {
  const { rows } = await query(
    `SELECT ${CLIENT_PLAN_COLUMNS} FROM client_plans
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function endClientPlan(tenantId, id, endedOn) {
  const { rows } = await query(
    `UPDATE client_plans
        SET ended_on = COALESCE($3::date, current_date),
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL AND ended_on IS NULL
      RETURNING ${CLIENT_PLAN_COLUMNS}`,
    [tenantId, id, endedOn ?? null],
  );
  if (!rows[0]) throw new NotFoundError('client plan not found');
  return camelKeys(rows[0]);
}

// Every client on a plan, for the plan screen.
export async function clientsOnPlan(tenantId, planId) {
  const { rows } = await query(
    `SELECT cl.id, cl.name, c.started_on
       FROM client_plans c
       JOIN clients cl ON cl.id = c.client_id
      WHERE c.tenant_id = $1 AND c.plan_id = $2
        AND c.deleted_at IS NULL AND c.ended_on IS NULL
        AND cl.deleted_at IS NULL
      ORDER BY lower(cl.name)`,
    [tenantId, planId],
  );
  return rows.map(camelKeys);
}
