// Technology domains, the standards library, client exceptions, assessments
// and initiatives. The only place with SQL for any of them.
//
// Every query is scoped by tenant. Nothing is hard deleted.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';

const DOMAIN_COLUMNS = `
  id, tenant_id, key, name, description, position,
  version, created_at, updated_at, deleted_at
`;

const STANDARD_COLUMNS = `
  id, tenant_id, domain_id, key, title, why, how_to_assess, evidence_system,
  weight, satisfactory_descriptor, needs_attention_descriptor,
  at_risk_descriptor, auto_source, position, published_at,
  version, created_at, updated_at, deleted_at
`;

const LINK_COLUMNS = `
  id, tenant_id, standard_id, kind, label, url, process_template_id,
  position, created_at, deleted_at
`;

const CLIENT_STANDARD_COLUMNS = `
  id, tenant_id, client_id, standard_id, action, reason, remediation,
  title, why, how_to_assess, weight, decided_by, decided_at,
  version, created_at, updated_at, deleted_at
`;

const ASSESSMENT_COLUMNS = `
  id, tenant_id, client_id, title, status, assessed_on, assessor_user_id,
  alignment_score, coverage, published_at,
  version, created_at, updated_at, deleted_at
`;

const ITEM_COLUMNS = `
  id, tenant_id, assessment_id, standard_id, domain_id, rating, comment,
  source, suggested_rating, suggested_reason, suggested_at,
  rated_by, rated_at, title_at_time, why_at_time, how_to_assess_at_time,
  weight_at_time, version, created_at, updated_at, deleted_at
`;

const INITIATIVE_COLUMNS = `
  id, tenant_id, client_id, domain_id, title, summary, recommendation,
  status, priority, estimated_hours, assessment_item_id, client_standard_id,
  quote_ref, created_by, version, created_at, updated_at, deleted_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// --- technology domains -----------------------------------------------------

export async function listDomains(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(DOMAIN_COLUMNS, 'd')},
            (SELECT count(*)::integer FROM standards s
              WHERE s.domain_id = d.id AND s.deleted_at IS NULL) AS standard_count
       FROM technology_domains d
      WHERE d.tenant_id = $1 AND d.deleted_at IS NULL
      ORDER BY d.position, lower(d.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function findDomain(tenantId, id) {
  const { rows } = await query(
    `SELECT ${DOMAIN_COLUMNS} FROM technology_domains
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function createDomain(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO technology_domains (tenant_id, key, name, description, position)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${DOMAIN_COLUMNS}`,
    [tenantId, data.key, data.name, data.description ?? null, data.position ?? 0],
  );
  return camelKeys(rows[0]);
}

export async function updateDomain(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE technology_domains
        SET name = COALESCE($4, name),
            description = COALESCE($5, description),
            position = COALESCE($6, position),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${DOMAIN_COLUMNS}`,
    [tenantId, id, version, data.name ?? null, data.description ?? null, data.position ?? null],
  );
  if (!rows[0]) throw new ConflictError('domain changed since you loaded it');
  return camelKeys(rows[0]);
}

export async function deleteDomain(tenantId, id) {
  return tx(async (client) => {
    const { rows: used } = await client.query(
      `SELECT count(*)::integer AS n FROM standards
        WHERE tenant_id = $1 AND domain_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    if (used[0].n > 0) {
      const err = new Error(`${used[0].n} standards are filed under this domain`);
      err.status = 409;
      throw err;
    }
    const { rows } = await client.query(
      `UPDATE technology_domains SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('domain not found');
    return { ok: true };
  });
}

// --- the standards library --------------------------------------------------

export async function listStandards(tenantId, { domainId = null, includeUnpublished = true } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(STANDARD_COLUMNS, 's')},
            d.name AS domain_name, d.key AS domain_key, d.position AS domain_position,
            (SELECT count(*)::integer FROM standard_links l
              WHERE l.standard_id = s.id AND l.deleted_at IS NULL) AS link_count,
            (SELECT count(*)::integer FROM client_standards c
              WHERE c.standard_id = s.id AND c.deleted_at IS NULL) AS exception_count
       FROM standards s
       JOIN technology_domains d ON d.id = s.domain_id
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL
        AND ($2::uuid IS NULL OR s.domain_id = $2)
        AND ($3::boolean OR s.published_at IS NOT NULL)
      ORDER BY d.position, s.position, lower(s.title)`,
    [tenantId, domainId, includeUnpublished],
  );
  return rows.map(camelKeys);
}

export async function findStandard(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(STANDARD_COLUMNS, 's')},
            d.name AS domain_name, d.key AS domain_key
       FROM standards s
       JOIN technology_domains d ON d.id = s.domain_id
      WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL`,
    [tenantId, id],
  );
  if (!rows[0]) return null;
  const standard = camelKeys(rows[0]);
  standard.links = await listLinks(tenantId, id);
  return standard;
}

export async function createStandard(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO standards
       (tenant_id, domain_id, key, title, why, how_to_assess, evidence_system,
        weight, satisfactory_descriptor, needs_attention_descriptor,
        at_risk_descriptor, auto_source, position, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING ${STANDARD_COLUMNS}`,
    [
      tenantId, data.domainId, data.key, data.title, data.why ?? null,
      data.howToAssess ?? null, data.evidenceSystem ?? null, data.weight ?? 3,
      data.satisfactoryDescriptor ?? null, data.needsAttentionDescriptor ?? null,
      data.atRiskDescriptor ?? null, data.autoSource ?? null, data.position ?? 0,
      data.published === false ? null : new Date(),
    ],
  );
  return camelKeys(rows[0]);
}

export async function updateStandard(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE standards
        SET domain_id = COALESCE($4, domain_id),
            title = COALESCE($5, title),
            why = COALESCE($6, why),
            how_to_assess = COALESCE($7, how_to_assess),
            evidence_system = COALESCE($8, evidence_system),
            weight = COALESCE($9, weight),
            satisfactory_descriptor = COALESCE($10, satisfactory_descriptor),
            needs_attention_descriptor = COALESCE($11, needs_attention_descriptor),
            at_risk_descriptor = COALESCE($12, at_risk_descriptor),
            auto_source = COALESCE($13, auto_source),
            position = COALESCE($14, position),
            published_at = CASE WHEN $15::boolean IS NULL THEN published_at
                                WHEN $15::boolean THEN COALESCE(published_at, now())
                                ELSE NULL END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${STANDARD_COLUMNS}`,
    [
      tenantId, id, version, data.domainId ?? null, data.title ?? null,
      data.why ?? null, data.howToAssess ?? null, data.evidenceSystem ?? null,
      data.weight ?? null, data.satisfactoryDescriptor ?? null,
      data.needsAttentionDescriptor ?? null, data.atRiskDescriptor ?? null,
      data.autoSource ?? null, data.position ?? null,
      data.published === undefined ? null : Boolean(data.published),
    ],
  );
  if (!rows[0]) throw new ConflictError('standard changed since you loaded it');
  return camelKeys(rows[0]);
}

export async function deleteStandard(tenantId, id) {
  const { rows } = await query(
    `UPDATE standards SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('standard not found');
  return { ok: true };
}

export async function listLinks(tenantId, standardId) {
  const { rows } = await query(
    `SELECT ${prefixed(LINK_COLUMNS, 'l')}, p.name AS process_name
       FROM standard_links l
       LEFT JOIN process_templates p ON p.id = l.process_template_id
      WHERE l.tenant_id = $1 AND l.standard_id = $2 AND l.deleted_at IS NULL
      ORDER BY l.position, l.label`,
    [tenantId, standardId],
  );
  return rows.map(camelKeys);
}

export async function addLink(tenantId, standardId, data) {
  const { rows } = await query(
    `INSERT INTO standard_links
       (tenant_id, standard_id, kind, label, url, process_template_id, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${LINK_COLUMNS}`,
    [
      tenantId, standardId, data.kind, data.label, data.url ?? null,
      data.processTemplateId ?? null, data.position ?? 0,
    ],
  );
  return camelKeys(rows[0]);
}

export async function removeLink(tenantId, id) {
  const { rows } = await query(
    `UPDATE standard_links SET deleted_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('link not found');
  return { ok: true };
}

// --- what a client does differently -----------------------------------------

export async function listClientStandards(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${prefixed(CLIENT_STANDARD_COLUMNS, 'c')}, u.name AS decided_by_name
       FROM client_standards c
       LEFT JOIN users u ON u.id = c.decided_by
      WHERE c.tenant_id = $1 AND c.client_id = $2 AND c.deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

// Every client who has already decided otherwise about this standard, so a
// change to it can say who it will not reach.
export async function exceptionsForStandard(tenantId, standardId) {
  const { rows } = await query(
    `SELECT c.client_id, c.standard_id, c.action, c.reason, cl.name AS client_name
       FROM client_standards c
       JOIN clients cl ON cl.id = c.client_id
      WHERE c.tenant_id = $1 AND c.standard_id = $2 AND c.deleted_at IS NULL
      ORDER BY lower(cl.name)`,
    [tenantId, standardId],
  );
  return rows.map(camelKeys);
}

export async function allExceptions(tenantId) {
  const { rows } = await query(
    `SELECT client_id, standard_id, action FROM client_standards
      WHERE tenant_id = $1 AND deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function setClientStandard(tenantId, data) {
  // The predicate has to match the partial index exactly, NOT NULL included,
  // or Postgres refuses the conflict target.
  const { rows } = await query(
    `INSERT INTO client_standards
       (tenant_id, client_id, standard_id, action, reason, remediation,
        title, why, how_to_assess, weight, decided_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (client_id, standard_id) WHERE deleted_at IS NULL
     DO UPDATE SET action = EXCLUDED.action,
                   reason = EXCLUDED.reason,
                   remediation = EXCLUDED.remediation,
                   title = EXCLUDED.title,
                   why = EXCLUDED.why,
                   how_to_assess = EXCLUDED.how_to_assess,
                   weight = EXCLUDED.weight,
                   decided_by = EXCLUDED.decided_by,
                   decided_at = now(),
                   version = client_standards.version + 1,
                   updated_at = now()
     RETURNING ${CLIENT_STANDARD_COLUMNS}`,
    [
      tenantId, data.clientId, data.standardId, data.action, data.reason,
      data.remediation ?? null, data.title ?? null, data.why ?? null,
      data.howToAssess ?? null, data.weight ?? null, data.decidedBy ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function clearClientStandard(tenantId, clientId, standardId) {
  const { rows } = await query(
    `UPDATE client_standards SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND standard_id = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, clientId, standardId],
  );
  if (!rows[0]) throw new NotFoundError('exception not found');
  return { ok: true };
}

// --- assessments ------------------------------------------------------------

export async function listAssessments(tenantId, { clientId = null } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(ASSESSMENT_COLUMNS, 'a')}, cl.name AS client_name,
            u.name AS assessor_name,
            (SELECT count(*)::integer FROM assessment_items i
              WHERE i.assessment_id = a.id AND i.deleted_at IS NULL) AS item_count,
            (SELECT count(*)::integer FROM assessment_items i
              WHERE i.assessment_id = a.id AND i.deleted_at IS NULL
                AND i.rating IS NOT NULL) AS rated_count
       FROM assessments a
       JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN users u ON u.id = a.assessor_user_id
      WHERE a.tenant_id = $1 AND a.deleted_at IS NULL
        AND ($2::uuid IS NULL OR a.client_id = $2)
      ORDER BY a.assessed_on DESC, a.created_at DESC`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function findAssessment(tenantId, id) {
  const { rows } = await query(
    `SELECT ${prefixed(ASSESSMENT_COLUMNS, 'a')}, cl.name AS client_name,
            u.name AS assessor_name
       FROM assessments a
       JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN users u ON u.id = a.assessor_user_id
      WHERE a.tenant_id = $1 AND a.id = $2 AND a.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function itemsFor(tenantId, assessmentId) {
  const { rows } = await query(
    `SELECT ${prefixed(ITEM_COLUMNS, 'i')},
            d.name AS domain_name, d.key AS domain_key, d.position AS domain_position,
            s.key AS standard_key, s.evidence_system, s.auto_source,
            s.satisfactory_descriptor, s.needs_attention_descriptor, s.at_risk_descriptor,
            u.name AS rated_by_name,
            (SELECT count(*)::integer FROM initiatives n
              WHERE n.assessment_item_id = i.id AND n.deleted_at IS NULL) AS initiative_count
       FROM assessment_items i
       JOIN technology_domains d ON d.id = i.domain_id
       JOIN standards s ON s.id = i.standard_id
       LEFT JOIN users u ON u.id = i.rated_by
      WHERE i.tenant_id = $1 AND i.assessment_id = $2 AND i.deleted_at IS NULL
      ORDER BY d.position, i.title_at_time`,
    [tenantId, assessmentId],
  );
  return rows.map(camelKeys);
}

// One item, with the client it belongs to, for raising an initiative.
export async function findItem(tenantId, itemId) {
  const { rows } = await query(
    `SELECT i.id, i.domain_id, i.title_at_time, i.comment, i.rating,
            i.weight_at_time, a.client_id, a.id AS assessment_id
       FROM assessment_items i
       JOIN assessments a ON a.id = i.assessment_id
      WHERE i.tenant_id = $1 AND i.id = $2 AND i.deleted_at IS NULL`,
    [tenantId, itemId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function createAssessment(tenantId, data, items) {
  return tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO assessments (tenant_id, client_id, title, assessed_on, assessor_user_id)
       VALUES ($1, $2, $3, COALESCE($4::date, current_date), $5)
       RETURNING ${ASSESSMENT_COLUMNS}`,
      [tenantId, data.clientId, data.title, data.assessedOn ?? null, data.assessorUserId ?? null],
    );
    const assessment = camelKeys(rows[0]);

    for (const item of items) {
      await client.query(
        `INSERT INTO assessment_items
           (tenant_id, assessment_id, standard_id, domain_id,
            title_at_time, why_at_time, how_to_assess_at_time, weight_at_time)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          tenantId, assessment.id, item.standardId, item.domainId,
          item.titleAtTime, item.whyAtTime ?? null,
          item.howToAssessAtTime ?? null, item.weightAtTime,
        ],
      );
    }

    return assessment;
  });
}

export async function rateItem(tenantId, itemId, data, version) {
  const { rows } = await query(
    `UPDATE assessment_items
        SET rating = $4,
            comment = COALESCE($5, comment),
            source = $6,
            rated_by = $7,
            rated_at = now(),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${ITEM_COLUMNS}`,
    [
      tenantId, itemId, version, data.rating ?? null, data.comment ?? null,
      data.source ?? 'manual', data.ratedBy ?? null,
    ],
  );
  if (!rows[0]) throw new ConflictError('item changed since you loaded it');
  return camelKeys(rows[0]);
}

// A connector or a plan may suggest. It never rates. The rating column is
// left exactly as it was.
export async function recordSuggestions(tenantId, assessmentId, suggestions) {
  if (!suggestions.length) return 0;
  return tx(async (client) => {
    let n = 0;
    for (const suggestion of suggestions) {
      const { rowCount } = await client.query(
        `UPDATE assessment_items
            SET suggested_rating = $4,
                suggested_reason = $5,
                suggested_at = now(),
                source = CASE WHEN rating IS NULL THEN 'suggested' ELSE source END,
                updated_at = now()
          WHERE tenant_id = $1 AND assessment_id = $2 AND standard_id = $3
            AND deleted_at IS NULL`,
        [tenantId, assessmentId, suggestion.standardId, suggestion.suggestedRating, suggestion.suggestedReason],
      );
      n += rowCount;
    }
    return n;
  });
}

export async function publishAssessment(tenantId, id, scores, version) {
  const { rows } = await query(
    `UPDATE assessments
        SET status = 'published',
            alignment_score = $4,
            coverage = $5,
            published_at = now(),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${ASSESSMENT_COLUMNS}`,
    [tenantId, id, version, scores.score ?? null, scores.coverage ?? null],
  );
  if (!rows[0]) throw new ConflictError('assessment changed since you loaded it');
  return camelKeys(rows[0]);
}

// --- initiatives ------------------------------------------------------------

export async function listInitiatives(tenantId, { clientId = null, status = null } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(INITIATIVE_COLUMNS, 'n')}, cl.name AS client_name,
            d.name AS domain_name
       FROM initiatives n
       JOIN clients cl ON cl.id = n.client_id
       LEFT JOIN technology_domains d ON d.id = n.domain_id
      WHERE n.tenant_id = $1 AND n.deleted_at IS NULL
        AND ($2::uuid IS NULL OR n.client_id = $2)
        AND ($3::text IS NULL OR n.status = $3)
      ORDER BY n.priority, n.created_at DESC`,
    [tenantId, clientId, status],
  );
  return rows.map(camelKeys);
}

export async function createInitiative(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO initiatives
       (tenant_id, client_id, domain_id, title, summary, recommendation,
        status, priority, estimated_hours, assessment_item_id,
        client_standard_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'proposed'), COALESCE($8, 3), $9, $10, $11, $12)
     RETURNING ${INITIATIVE_COLUMNS}`,
    [
      tenantId, data.clientId, data.domainId ?? null, data.title,
      data.summary ?? null, data.recommendation ?? null, data.status ?? null,
      data.priority ?? null, data.estimatedHours ?? null,
      data.assessmentItemId ?? null, data.clientStandardId ?? null,
      data.createdBy ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function updateInitiative(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE initiatives
        SET title = COALESCE($4, title),
            summary = COALESCE($5, summary),
            recommendation = COALESCE($6, recommendation),
            status = COALESCE($7, status),
            priority = COALESCE($8, priority),
            estimated_hours = COALESCE($9, estimated_hours),
            quote_ref = COALESCE($10, quote_ref),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${INITIATIVE_COLUMNS}`,
    [
      tenantId, id, version, data.title ?? null, data.summary ?? null,
      data.recommendation ?? null, data.status ?? null, data.priority ?? null,
      data.estimatedHours ?? null, data.quoteRef ?? null,
    ],
  );
  if (!rows[0]) throw new ConflictError('initiative changed since you loaded it');
  return camelKeys(rows[0]);
}
