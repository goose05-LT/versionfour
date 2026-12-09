// asset_types and asset_type_mappings. Lindentech's own vocabulary, and
// what each vendor's names mean in it.

import { query, tx, camelKeys, ConflictError, NotFoundError } from '../db.js';
import { SEED_TYPES, SEED_SECTIONS, SEED_TYPE_SECTIONS } from '../domain/assetTypes.js';

const TYPE_COLUMNS = `
  id, tenant_id, key, name, kind, sort, section_id, body,
  version, created_at, updated_at, deleted_at
`;

const SECTION_COLUMNS = `
  id, tenant_id, key, name, group_name, sort,
  version, created_at, updated_at, deleted_at
`;

// The section carried on the type, so one read draws the client menu.
// Named rather than joined into a nested object, because every other
// row in this file is flat and a caller should not have to know which
// ones are not.
const TYPE_WITH_SECTION = `
  t.id, t.tenant_id, t.key, t.name, t.kind, t.sort, t.section_id, t.body,
  t.version, t.created_at, t.updated_at, t.deleted_at,
  s.key AS section_key, s.name AS section_name,
  s.group_name AS section_group, s.sort AS section_sort
`;

const MAP_COLUMNS = `
  id, tenant_id, source, source_id, source_name,
  asset_type_id, suggested_type_id, suggestion_reason,
  confirmed_at, confirmed_by, excluded_at, excluded_by, excluded_reason,
  asset_count, last_seen_at,
  version, created_at, updated_at, deleted_at
`;

export async function listTypes(tenantId, { includeDeleted = false } = {}) {
  const { rows } = await query(
    `SELECT ${TYPE_WITH_SECTION}
       FROM asset_types t
       LEFT JOIN client_sections s ON s.id = t.section_id AND s.deleted_at IS NULL
      WHERE t.tenant_id = $1 AND ($2::boolean OR t.deleted_at IS NULL)
      ORDER BY t.sort, lower(t.name)`,
    [tenantId, includeDeleted],
  );
  return rows.map(camelKeys);
}

// Seeds the starting list once. Idempotent: a type somebody renamed or
// deleted is left exactly as they left it, because the list is theirs from
// the moment it exists.
//
// The sections go in first, so the types can point at them. Same rule:
// seeded once, then theirs.
export async function seedTypes(tenantId, types = SEED_TYPES) {
  return tx(async (client) => {
    const sectionIds = new Map();
    for (const section of SEED_SECTIONS) {
      const { rows } = await client.query(
        `INSERT INTO client_sections (tenant_id, key, name, group_name, sort)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [tenantId, section.key, section.name, section.group, section.sort],
      );
      // Nothing returned means it was already there, which is the
      // idempotent case and not a failure.
      if (rows[0]) sectionIds.set(section.key, rows[0].id);
      else {
        const found = await client.query(
          'SELECT id FROM client_sections WHERE tenant_id = $1 AND key = $2 AND deleted_at IS NULL',
          [tenantId, section.key],
        );
        if (found.rows[0]) sectionIds.set(section.key, found.rows[0].id);
      }
    }

    let inserted = 0;
    for (const type of types) {
      const sectionKey = SEED_TYPE_SECTIONS[type.key] ?? null;
      const { rowCount } = await client.query(
        `INSERT INTO asset_types (tenant_id, key, name, kind, sort, section_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [
          tenantId, type.key, type.name, type.kind, type.sort,
          sectionKey ? (sectionIds.get(sectionKey) ?? null) : null,
        ],
      );
      inserted += rowCount;
    }
    return { inserted, total: types.length, sections: sectionIds.size };
  });
}

export async function createType(tenantId, {
  key, name, kind = 'device', sort = 100, sectionId = null,
}) {
  const { rows } = await query(
    `INSERT INTO asset_types (tenant_id, key, name, kind, sort, section_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${TYPE_COLUMNS}`,
    [tenantId, key, name, kind, sort, sectionId],
  );
  return camelKeys(rows[0]);
}

export async function updateType(tenantId, id, version, patch) {
  const sets = [];
  const params = [tenantId, id, version];
  // section_id is here and takes null, because moving a type out of a
  // section is a decision somebody makes and not an omission.
  for (const [field, column] of [['name', 'name'], ['kind', 'kind'], ['sort', 'sort'], ['sectionId', 'section_id']]) {
    if (patch[field] === undefined) continue;
    params.push(patch[field]);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length === 0) return findType(tenantId, id);

  const { rows } = await query(
    `UPDATE asset_types SET ${sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${TYPE_COLUMNS}`,
    params,
  );
  if (rows.length === 0) {
    const current = await findType(tenantId, id);
    if (!current) throw new NotFoundError('Asset type not found');
    throw new ConflictError('This type was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

export async function findType(tenantId, id) {
  const { rows } = await query(
    `SELECT ${TYPE_COLUMNS} FROM asset_types
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function findTypeByKey(tenantId, key) {
  const { rows } = await query(
    `SELECT ${TYPE_COLUMNS} FROM asset_types
      WHERE tenant_id = $1 AND key = $2 AND deleted_at IS NULL`,
    [tenantId, key],
  );
  return camelKeys(rows[0]) ?? null;
}

// A type still in use cannot be removed without leaving assets pointing at
// nothing, so the count comes back with the refusal rather than after it.
export async function deleteType(tenantId, id, version) {
  const { rows: used } = await query(
    `SELECT count(*)::integer AS n FROM assets
      WHERE tenant_id = $1 AND asset_type_id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  if (used[0].n > 0) {
    const err = new Error(`${used[0].n} assets still use this type. Move them first.`);
    err.status = 400;
    throw err;
  }
  const { rows } = await query(
    `UPDATE asset_types SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (rows.length === 0) throw new ConflictError('This type was changed or is already gone');
  return true;
}

// --- sections ---------------------------------------------------------------
//
// Where a type appears on a client page. See migration 062: these used to
// be a constant in the browser, so a type an administrator added had
// nowhere to go.

export async function listSections(tenantId) {
  const { rows } = await query(
    `SELECT ${SECTION_COLUMNS} FROM client_sections
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY group_name, sort, lower(name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function createSection(tenantId, { key, name, groupName, sort = 100 }) {
  const { rows } = await query(
    `INSERT INTO client_sections (tenant_id, key, name, group_name, sort)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${SECTION_COLUMNS}`,
    [tenantId, key, name, groupName, sort],
  );
  return camelKeys(rows[0]);
}

export async function findSection(tenantId, id) {
  const { rows } = await query(
    `SELECT ${SECTION_COLUMNS} FROM client_sections
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function findSectionByKey(tenantId, key) {
  const { rows } = await query(
    `SELECT ${SECTION_COLUMNS} FROM client_sections
      WHERE tenant_id = $1 AND key = $2 AND deleted_at IS NULL`,
    [tenantId, key],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function updateSection(tenantId, id, version, patch) {
  const sets = [];
  const params = [tenantId, id, version];
  // Not the key. It is what the address bar carries, and a renamed key
  // breaks a link somebody wrote down. Renaming the section renames what
  // the rail says, which is the thing people actually want.
  for (const [field, column] of [['name', 'name'], ['groupName', 'group_name'], ['sort', 'sort']]) {
    if (patch[field] === undefined) continue;
    params.push(patch[field]);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length === 0) return findSection(tenantId, id);

  const { rows } = await query(
    `UPDATE client_sections SET ${sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${SECTION_COLUMNS}`,
    params,
  );
  if (rows.length === 0) {
    const current = await findSection(tenantId, id);
    if (!current) throw new NotFoundError('Section not found');
    throw new ConflictError('This section was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

// A section with types still in it cannot go, because the types would
// point at nothing and the assets under them would quietly leave the
// client page. The count comes back with the refusal rather than after
// it, so the message can say what to do.
export async function deleteSection(tenantId, id, version) {
  const { rows: used } = await query(
    `SELECT count(*)::integer AS n FROM asset_types
      WHERE tenant_id = $1 AND section_id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  if (used[0].n > 0) {
    const err = new Error(`${used[0].n} ${used[0].n === 1 ? 'type is' : 'types are'} still in this section. Move them first.`);
    err.status = 400;
    throw err;
  }
  const { rows } = await query(
    `UPDATE client_sections SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (rows.length === 0) throw new ConflictError('This section was changed or is already gone');
  return true;
}

// --- mappings ---------------------------------------------------------------

export async function listMappings(tenantId, { source = 'halo' } = {}) {
  const { rows } = await query(
    `SELECT m.${MAP_COLUMNS.trim().split(/\s*,\s*/).join(', m.')},
            t.key AS asset_type_key, t.name AS asset_type_name, t.kind AS asset_type_kind,
            s.key AS suggested_type_key, s.name AS suggested_type_name
       FROM asset_type_mappings m
       LEFT JOIN asset_types t ON t.id = m.asset_type_id AND t.deleted_at IS NULL
       LEFT JOIN asset_types s ON s.id = m.suggested_type_id AND s.deleted_at IS NULL
      WHERE m.tenant_id = $1 AND m.source = $2 AND m.deleted_at IS NULL
      ORDER BY m.asset_count DESC`,
    [tenantId, source],
  );
  return rows.map(camelKeys);
}

// Records that a vendor type exists and how many assets carry it. Never
// sets the mapping: seeing a type is not deciding what it means.
export async function recordSeenTypes(tenantId, source, seen) {
  return tx(async (client) => {
    let touched = 0;
    for (const row of seen) {
      await client.query(
        `INSERT INTO asset_type_mappings
           (tenant_id, source, source_id, source_name, asset_count, last_seen_at,
            suggested_type_id, suggestion_reason)
         VALUES ($1, $2, $3, $4, $5, now(), $6, $7)
         ON CONFLICT (tenant_id, source, source_id) WHERE deleted_at IS NULL
         DO UPDATE SET
           source_name = EXCLUDED.source_name,
           asset_count = EXCLUDED.asset_count,
           last_seen_at = now(),
           -- A suggestion is only refreshed while nobody has decided. Once
           -- a person has confirmed one, the rules stop having an opinion.
           suggested_type_id = CASE
             WHEN asset_type_mappings.confirmed_at IS NULL
             THEN EXCLUDED.suggested_type_id ELSE asset_type_mappings.suggested_type_id END,
           suggestion_reason = CASE
             WHEN asset_type_mappings.confirmed_at IS NULL
             THEN EXCLUDED.suggestion_reason ELSE asset_type_mappings.suggestion_reason END,
           updated_at = now()`,
        [
          tenantId, source, String(row.sourceId), row.sourceName,
          row.assetCount ?? 0, row.suggestedTypeId ?? null, row.suggestionReason ?? null,
        ],
      );
      touched += 1;
    }
    return touched;
  });
}

// A person confirming a mapping. assetTypeId null clears it back to
// unmapped, which is a legitimate decision and not an error.
export async function confirmMapping(tenantId, { source = 'halo', sourceId, assetTypeId, userId }) {
  const { rows } = await query(
    `UPDATE asset_type_mappings
        SET asset_type_id = $4,
            excluded_at = NULL, excluded_by = NULL, excluded_reason = NULL,
            confirmed_at = CASE WHEN $4::uuid IS NULL THEN NULL ELSE now() END,
            confirmed_by = CASE WHEN $4::uuid IS NULL THEN NULL ELSE $5::uuid END,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_id = $3 AND deleted_at IS NULL
      RETURNING ${MAP_COLUMNS}`,
    [tenantId, source, String(sourceId), assetTypeId, userId],
  );
  if (rows.length === 0) throw new NotFoundError('That vendor type has not been seen yet');
  return camelKeys(rows[0]);
}


// Excluding a vendor type. A decision in its own right, not an absence of
// one, so it clears any mapping and leaves the worklist.
export async function excludeMapping(tenantId, { source = 'halo', sourceId, userId, reason = null }) {
  const { rows } = await query(
    `UPDATE asset_type_mappings
        SET asset_type_id = NULL, confirmed_at = NULL, confirmed_by = NULL,
            excluded_at = now(), excluded_by = $4, excluded_reason = $5,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_id = $3 AND deleted_at IS NULL
      RETURNING ${MAP_COLUMNS}`,
    [tenantId, source, String(sourceId), userId, reason === null ? null : String(reason).slice(0, 500)],
  );
  if (rows.length === 0) throw new NotFoundError('That vendor type has not been seen yet');
  return camelKeys(rows[0]);
}

export async function unexcludeMapping(tenantId, { source = 'halo', sourceId }) {
  const { rows } = await query(
    `UPDATE asset_type_mappings
        SET excluded_at = NULL, excluded_by = NULL, excluded_reason = NULL,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND source = $2 AND source_id = $3 AND deleted_at IS NULL
      RETURNING ${MAP_COLUMNS}`,
    [tenantId, source, String(sourceId)],
  );
  if (rows.length === 0) throw new NotFoundError('That vendor type has not been seen yet');
  return camelKeys(rows[0]);
}

// The excluded set, so the import can mark assets rather than ask again.
export async function excludedSourceIds(tenantId, { source = 'halo' } = {}) {
  const { rows } = await query(
    `SELECT source_id FROM asset_type_mappings
      WHERE tenant_id = $1 AND source = $2 AND deleted_at IS NULL
        AND excluded_at IS NOT NULL`,
    [tenantId, source],
  );
  return new Set(rows.map((row) => String(row.source_id)));
}

// Confirmed mappings only, keyed by vendor type id, for the import to use.
// A suggestion is not a mapping and must not reach this map.
export async function confirmedMap(tenantId, { source = 'halo' } = {}) {
  const { rows } = await query(
    `SELECT m.source_id, t.id, t.name, t.kind
       FROM asset_type_mappings m
       JOIN asset_types t ON t.id = m.asset_type_id AND t.deleted_at IS NULL
      WHERE m.tenant_id = $1 AND m.source = $2 AND m.deleted_at IS NULL
        AND m.asset_type_id IS NOT NULL`,
    [tenantId, source],
  );
  return new Map(rows.map((row) => [String(row.source_id), {
    id: row.id, name: row.name, kind: row.kind,
  }]));
}
