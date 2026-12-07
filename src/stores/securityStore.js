// The Security section's own three tables: the headings, the items filed
// under them, and what one client's evidence says.
//
// Every query is scoped by tenant. Nothing is hard deleted.
//
// Areas and items are the tenant's shape and carry no client_id. Evidence
// is the only part that is about a client, and it carries both.

import {
  query, camelKeys, said, blankToNull, noRowError, NotFoundError,
} from '../db.js';

const AREA_COLUMNS = `
  id, tenant_id, key, name, blurb, position,
  version, created_by, created_at, updated_at, deleted_at
`;

const ITEM_COLUMNS = `
  id, tenant_id, area_id, feature_id, name, detail, position,
  standard_id, default_system_id,
  version, created_by, created_at, updated_at, deleted_at
`;

const EVIDENCE_COLUMNS = `
  id, tenant_id, client_id, item_id, state, note,
  checked_on, checked_by, review_due, document_id,
  system_id, product_note, responsibility, responsible_note, coverage,
  why_not, raised_on, raised_by, client_response, client_response_on,
  client_response_note,
  version, created_at, updated_at, deleted_at
`;

const _row = (row) => camelKeys(row);

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// --- headings ---------------------------------------------------------------

export async function listAreas(tenantId) {
  const { rows } = await query(
    `SELECT ${AREA_COLUMNS} FROM security_areas
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY position, lower(name)`,
    [tenantId],
  );
  return rows.map(_row);
}

export async function findArea(tenantId, id) {
  const { rows } = await query(
    `SELECT ${AREA_COLUMNS} FROM security_areas
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return _row(rows[0]);
}

// The key is ours, not typed by anybody: a heading renamed from Devices to
// Endpoints keeps the key it was seeded with, so a later migration can
// still find it.
function keyFrom(name) {
  const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '').slice(0, 40);
  return slug || `area-${Math.random().toString(36).slice(2, 8)}`;
}

export async function createArea(tenantId, data, userId = null) {
  const name = String(data.name ?? '').trim();
  if (!name) throw new Error('A heading needs a name');
  const { rows } = await query(
    `INSERT INTO security_areas (tenant_id, key, name, blurb, position, created_by)
     VALUES ($1, $2, $3, $4,
       COALESCE($5, (SELECT COALESCE(MAX(position), 0) + 10 FROM security_areas
                      WHERE tenant_id = $1 AND deleted_at IS NULL)),
       $6)
     RETURNING ${AREA_COLUMNS}`,
    [tenantId, data.key ? String(data.key) : keyFrom(name), name,
      blankToNull(data.blurb ?? null), data.position ?? null, userId],
  );
  return _row(rows[0]);
}

export async function updateArea(tenantId, id, data) {
  const sets = [];
  const values = [tenantId, id, data.version];
  const set = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (said(data, 'name')) set('name', String(data.name).trim());
  if (said(data, 'blurb')) set('blurb', blankToNull(data.blurb));
  if (said(data, 'position')) set('position', data.position);
  if (!sets.length) {
    const current = await findArea(tenantId, id);
    if (!current) throw new NotFoundError('Heading not found');
    return current;
  }
  sets.push('version = version + 1', 'updated_at = now()');

  const { rows } = await query(
    `UPDATE security_areas SET ${sets.join(', ')}
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${AREA_COLUMNS}`,
    values,
  );
  if (!rows[0]) {
    throw await noRowError('security_areas', tenantId, id, {
      thing: 'Heading',
      conflict: 'This heading changed since you loaded it. Reload and try again.',
    });
  }
  return _row(rows[0]);
}

// A heading with items under it is not deleted. The items would be
// orphaned and would vanish from the one screen that has to list them,
// which is a silent data loss wearing a tidy-up's clothes.
export async function removeArea(tenantId, id) {
  const { rows: still } = await query(
    `SELECT count(*)::int AS n FROM security_items
      WHERE tenant_id = $1 AND area_id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  if (still[0].n > 0) {
    const err = new Error(still[0].n === 1
      ? 'One item is filed under this heading. Move it first.'
      : `${still[0].n} items are filed under this heading. Move them first.`);
    err.status = 400;
    throw err;
  }
  const { rows } = await query(
    `UPDATE security_areas SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('Heading not found');
  return { id };
}

// --- items ------------------------------------------------------------------

// The feature's own name and group come across, because an item that is a
// plan feature is called whatever the Plans screen calls it.
export async function listItems(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(ITEM_COLUMNS, 'i')},
            f.name AS feature_name, f.description AS feature_detail,
            g.name AS feature_group,
            s.title AS standard_title, s.why AS standard_why,
            s.how_to_assess AS standard_how_to_assess,
            y.name AS default_system_name, y.url AS default_system_url
       FROM security_items i
       LEFT JOIN plan_features f ON f.id = i.feature_id AND f.deleted_at IS NULL
       LEFT JOIN plan_feature_groups g ON g.id = f.group_id
       LEFT JOIN standards s ON s.id = i.standard_id AND s.deleted_at IS NULL
       LEFT JOIN systems y ON y.id = i.default_system_id AND y.deleted_at IS NULL
      WHERE i.tenant_id = $1 AND i.deleted_at IS NULL
      ORDER BY i.position, lower(COALESCE(f.name, i.name))`,
    [tenantId],
  );
  return rows.map(_row);
}

export async function findItem(tenantId, id) {
  const { rows } = await query(
    `SELECT ${ITEM_COLUMNS} FROM security_items
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return _row(rows[0]);
}

export async function createItem(tenantId, data, userId = null) {
  const featureId = data.featureId ? String(data.featureId) : null;
  const name = blankToNull(String(data.name ?? '').trim());
  if (!featureId && !name) throw new Error('An item needs a name, or a plan feature to take one from');

  const { rows } = await query(
    `INSERT INTO security_items
       (tenant_id, area_id, feature_id, name, detail, position, created_by,
        standard_id, default_system_id)
     VALUES ($1, $2, $3, $4, $5,
       COALESCE($6, (SELECT COALESCE(MAX(position), 0) + 10 FROM security_items
                      WHERE tenant_id = $1 AND area_id = $2 AND deleted_at IS NULL)),
       $7, $8, $9)
     RETURNING ${ITEM_COLUMNS}`,
    [tenantId, data.areaId, featureId, featureId ? null : name,
      blankToNull(data.detail ?? null), data.position ?? null, userId,
      data.standardId || null, data.defaultSystemId || null],
  );
  return _row(rows[0]);
}

export async function updateItem(tenantId, id, data) {
  const sets = [];
  const values = [tenantId, id, data.version];
  const set = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (said(data, 'areaId')) set('area_id', data.areaId);
  if (said(data, 'name')) set('name', blankToNull(data.name));
  if (said(data, 'detail')) set('detail', blankToNull(data.detail));
  if (said(data, 'position')) set('position', data.position);
  if (said(data, 'standardId')) set('standard_id', data.standardId || null);
  if (said(data, 'defaultSystemId')) set('default_system_id', data.defaultSystemId || null);
  if (!sets.length) {
    const current = await findItem(tenantId, id);
    if (!current) throw new NotFoundError('Item not found');
    return current;
  }
  sets.push('version = version + 1', 'updated_at = now()');

  const { rows } = await query(
    `UPDATE security_items SET ${sets.join(', ')}
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${ITEM_COLUMNS}`,
    values,
  );
  if (!rows[0]) {
    throw await noRowError('security_items', tenantId, id, {
      thing: 'Item',
      conflict: 'This item changed since you loaded it. Reload and try again.',
    });
  }
  return _row(rows[0]);
}

// The evidence written against it on every client goes too, because an
// answer to a question nobody is asking any more is not an answer.
export async function removeItem(tenantId, id) {
  const { rows } = await query(
    `UPDATE security_items SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('Item not found');
  await query(
    `UPDATE security_evidence SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND item_id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return { id };
}

// --- evidence, which is the only part about one client ----------------------

export async function listEvidence(tenantId, clientId) {
  const { rows } = await query(
    `SELECT ${prefixed(EVIDENCE_COLUMNS, 'e')},
            u.name AS checked_by_name,
            r.name AS raised_by_name,
            d.title AS document_title,
            y.name AS system_name, y.url AS system_url
       FROM security_evidence e
       LEFT JOIN users u ON u.id = e.checked_by
       LEFT JOIN users r ON r.id = e.raised_by
       LEFT JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
       LEFT JOIN systems y ON y.id = e.system_id AND y.deleted_at IS NULL
      WHERE e.tenant_id = $1 AND e.client_id = $2 AND e.deleted_at IS NULL`,
    [tenantId, clientId],
  );
  return rows.map(_row);
}

// One standing answer per client per item, replaced when it is looked at
// again. The insert and the update are one statement so two technicians
// finishing at the same moment cannot leave two rows behind, which the
// unique index would refuse anyway and which this turns into the right
// answer instead of an error.
// The whole form is written every time. A field left empty is the person
// saying it is empty, not the person declining to mention it, so the
// statement sets every column rather than merging: a half-saved record
// that still shows last month's coverage figure would be worse than a
// blank one, because it would still look answered.
//
// raised_by is the exception, and deliberately. Who put it to the client
// is a fact about one moment, not a field anybody edits, so it stays with
// the date it was recorded against and is only re-attributed when the
// date itself changes.
export async function recordEvidence(tenantId, clientId, itemId, data, userId = null) {
  const { rows } = await query(
    `INSERT INTO security_evidence
       (tenant_id, client_id, item_id, state, note, checked_on, checked_by,
        review_due, document_id,
        system_id, product_note, responsibility, responsible_note, coverage,
        why_not, raised_on, raised_by, client_response, client_response_on,
        client_response_note)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7, $8::date, $9,
       $10, $11, $12, $13, $14,
       $15, $16::date, CASE WHEN $16::date IS NULL THEN NULL ELSE $7::uuid END,
       $17, $18::date, $19)
     ON CONFLICT (tenant_id, client_id, item_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       state = EXCLUDED.state,
       note = EXCLUDED.note,
       checked_on = EXCLUDED.checked_on,
       checked_by = EXCLUDED.checked_by,
       review_due = EXCLUDED.review_due,
       document_id = EXCLUDED.document_id,
       system_id = EXCLUDED.system_id,
       product_note = EXCLUDED.product_note,
       responsibility = EXCLUDED.responsibility,
       responsible_note = EXCLUDED.responsible_note,
       coverage = EXCLUDED.coverage,
       why_not = EXCLUDED.why_not,
       raised_on = EXCLUDED.raised_on,
       raised_by = CASE
         WHEN EXCLUDED.raised_on IS NULL THEN NULL
         WHEN security_evidence.raised_on IS DISTINCT FROM EXCLUDED.raised_on
           THEN EXCLUDED.raised_by
         ELSE COALESCE(security_evidence.raised_by, EXCLUDED.raised_by)
       END,
       client_response = EXCLUDED.client_response,
       client_response_on = EXCLUDED.client_response_on,
       client_response_note = EXCLUDED.client_response_note,
       version = security_evidence.version + 1,
       updated_at = now()
     RETURNING ${EVIDENCE_COLUMNS}`,
    [tenantId, clientId, itemId, data.state, blankToNull(data.note ?? null),
      blankToNull(data.checkedOn ?? null), userId,
      blankToNull(data.reviewDue ?? null), data.documentId ?? null,
      data.systemId || null, blankToNull(data.productNote ?? null),
      blankToNull(data.responsibility ?? null),
      blankToNull(data.responsibleNote ?? null),
      blankToNull(data.coverage ?? null),
      blankToNull(data.whyNot ?? null),
      blankToNull(data.raisedOn ?? null),
      blankToNull(data.clientResponse ?? null),
      blankToNull(data.clientResponseOn ?? null),
      blankToNull(data.clientResponseNote ?? null)],
  );
  return _row(rows[0]);
}

// Taking an answer back, which is not the same as answering "no". The row
// goes and the item reads "nobody has said" again, which is the truth
// once somebody has withdrawn what they said.
export async function clearEvidence(tenantId, clientId, itemId) {
  const { rows } = await query(
    `UPDATE security_evidence SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND client_id = $2 AND item_id = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, clientId, itemId],
  );
  if (!rows[0]) throw new NotFoundError('Nothing was recorded against this item');
  return { id: rows[0].id };
}
