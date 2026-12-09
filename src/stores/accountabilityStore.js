// Teams, systems, who is accountable and responsible, and which systems the
// work happens in. The only place with SQL for any of them.
//
// One store rather than four, because the answer is the same shape against a
// plan inclusion, a standard, a process and an onboarding step.

import {
  query, tx, camelKeys, said, blankToNull, noRowError, NotFoundError, ConflictError,
} from '../db.js';

const TEAM_COLUMNS = `
  id, tenant_id, key, name, description, position,
  version, created_at, updated_at, deleted_at
`;

const ROLE_COLUMNS = `
  id, tenant_id, key, name, description, position,
  version, created_at, updated_at, deleted_at
`;

const SYSTEM_COLUMNS = `
  id, tenant_id, key, name, vendor, purpose, url, category, team_id,
  owner_user_id, position, retired_at,
  version, created_at, updated_at, deleted_at
`;

const RESPONSIBILITY_COLUMNS = `
  id, tenant_id, subject_type, subject_id, kind, team_id, role_id, user_id,
  relation, system_owner_id,
  note, created_by, version, created_at, updated_at, deleted_at
`;

function prefixed(columns, alias) {
  return columns.trim().split(/\s*,\s*/).map((c) => `${alias}.${c}`).join(', ');
}

// Every way a responsibility names somebody, resolved to a name, in one
// fragment so the three queries that read responsibilities cannot drift
// into resolving four of the five.
//
// The last two are the ones worth reading twice. A position names a slot
// on a client, so it only resolves where the subject is a client: on a
// standard or a plan inclusion "the account manager" is a standing answer
// with no single occupant, and the screen says so rather than inventing
// one. A system owner resolves wherever it is named, because a system has
// exactly one owner whatever the work is.
const RESPONSIBILITY_NAMES = `
            t.name AS team_name, t.key AS team_key,
            ro.name AS role_name, ro.key AS role_key,
            u.name AS user_name,
            sy.name AS system_name, sy.retired_at AS system_retired_at,
            so.id AS owner_user_id, so.name AS owner_user_name,
            ru.id AS relation_user_id, ru.name AS relation_user_name
`;

const RESPONSIBILITY_JOINS = `
       LEFT JOIN teams t ON t.id = r.team_id AND t.deleted_at IS NULL
       LEFT JOIN roles ro ON ro.id = r.role_id AND ro.deleted_at IS NULL
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN systems sy ON sy.id = r.system_owner_id AND sy.deleted_at IS NULL
       LEFT JOIN users so ON so.id = sy.owner_user_id
       LEFT JOIN clients rc ON r.subject_type = 'client' AND rc.id = r.subject_id
                           AND rc.deleted_at IS NULL
       LEFT JOIN users ru ON ru.id = CASE r.relation
                                       WHEN 'tam' THEN rc.tam_user_id
                                       WHEN 'account_manager' THEN rc.account_manager_user_id
                                     END
`;

// --- teams ------------------------------------------------------------------

export async function listTeams(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(TEAM_COLUMNS, 't')},
            (SELECT count(*)::integer FROM clients c
              WHERE c.team_id = t.id AND c.deleted_at IS NULL AND NOT c.is_self) AS client_count,
            (SELECT count(*)::integer FROM responsibilities r
              WHERE r.team_id = t.id AND r.deleted_at IS NULL) AS responsibility_count,
            (SELECT count(*)::integer FROM users u
              WHERE u.team_id = t.id AND u.deleted_at IS NULL) AS user_count
       FROM teams t
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
      ORDER BY t.position, lower(t.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function createTeam(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO teams (tenant_id, key, name, description, position)
     VALUES ($1, $2, $3, $4,
             COALESCE($5, (SELECT COALESCE(max(position), 0) + 10
                             FROM teams WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${TEAM_COLUMNS}`,
    [tenantId, data.key, data.name, data.description ?? null, data.position ?? null],
  );
  return camelKeys(rows[0]);
}

export async function updateTeam(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE teams
        SET name = COALESCE($4, name),
            description = CASE WHEN $5::boolean THEN $6 ELSE description END,
            position = COALESCE($7, position),
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${TEAM_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null,
      said(data, 'description'), blankToNull(data.description ?? null),
      data.position ?? null,
    ],
  );
  if (!rows[0]) {
    throw await noRowError('teams', tenantId, id, {
      thing: 'team', conflict: 'team changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// A team somebody is still accountable to, or a team clients are filed under,
// is not deleted out from under them.
export async function deleteTeam(tenantId, id) {
  return tx(async (client) => {
    const { rows: used } = await client.query(
      // Both halves scoped by tenant, which they were not. The query
      // named $2 twice and never $1, so Postgres refused it with
      // "could not determine data type of parameter $1" and deleting a
      // team has never once worked: every attempt was a 500. Found on
      // 07/12/2026 clearing up two teams made while testing the
      // Systems screen.
      `SELECT (SELECT count(*)::integer FROM clients
                WHERE tenant_id = $1 AND team_id = $2
                  AND deleted_at IS NULL AND NOT is_self) AS clients,
              (SELECT count(*)::integer FROM responsibilities
                WHERE tenant_id = $1 AND team_id = $2
                  AND deleted_at IS NULL) AS responsibilities,
              -- Systems filed under this team as their area. Counted
              -- for the same reason as the other two: the join that
              -- reads the team's name filters out a deleted row, so the
              -- system would quietly go back to saying "not said" when
              -- somebody had in fact said.
              (SELECT count(*)::integer FROM systems
                WHERE tenant_id = $1 AND team_id = $2
                  AND deleted_at IS NULL) AS systems`,
      [tenantId, id],
    );
    const { clients, responsibilities, systems } = used[0];
    if (clients > 0 || responsibilities > 0 || systems > 0) {
      const parts = [];
      if (clients) parts.push(`${clients} clients`);
      if (responsibilities) parts.push(`${responsibilities} things they are named on`);
      if (systems) parts.push(`${systems} systems filed as their area`);
      const err = new Error(`That team still has ${parts.join(' and ')}.`);
      err.status = 409;
      throw err;
    }
    const { rows } = await client.query(
      `UPDATE teams SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('team not found');
    return { ok: true };
  });
}

// --- roles ------------------------------------------------------------------
//
// A role is a job somebody holds. A team is a group they belong to. Both can
// be accountable, and they answer different questions: a team answers whose
// area this is, a role answers whose job it is. Technical Account Manager is
// a role. Service Desk | Corporate is a team.

export async function listRoles(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(ROLE_COLUMNS, 'r')},
            (SELECT count(*)::integer FROM user_roles ur
              WHERE ur.role_id = r.id AND ur.deleted_at IS NULL) AS holder_count,
            (SELECT count(*)::integer FROM responsibilities x
              WHERE x.role_id = r.id AND x.deleted_at IS NULL) AS responsibility_count
       FROM roles r
      WHERE r.tenant_id = $1 AND r.deleted_at IS NULL
      ORDER BY r.position, lower(r.name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function createRole(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO roles (tenant_id, key, name, description, position)
     VALUES ($1, $2, $3, $4,
             COALESCE($5, (SELECT COALESCE(max(position), 0) + 10
                             FROM roles WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${ROLE_COLUMNS}`,
    [tenantId, data.key, data.name, data.description ?? null, data.position ?? null],
  );
  return camelKeys(rows[0]);
}

export async function updateRole(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE roles
        SET name = COALESCE($4, name),
            description = CASE WHEN $5::boolean THEN $6 ELSE description END,
            position = COALESCE($7, position),
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${ROLE_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null,
      said(data, 'description'), blankToNull(data.description ?? null),
      data.position ?? null,
    ],
  );
  if (!rows[0]) {
    const current = await query(
      'SELECT id FROM roles WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL',
      [tenantId, id],
    );
    if (!current.rows[0]) throw new NotFoundError('role not found');
    throw new ConflictError('This role was changed by somebody else. Reload and try again.');
  }
  return camelKeys(rows[0]);
}

// A role somebody is still accountable through is not deleted out from under
// them, and the message says what is in the way.
export async function deleteRole(tenantId, id) {
  return tx(async (client) => {
    const { rows: used } = await client.query(
      `SELECT count(*)::integer AS n FROM responsibilities
        WHERE tenant_id = $1 AND role_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    if (used[0].n > 0) {
      throw new ConflictError(
        `That role is named on ${used[0].n} thing${used[0].n === 1 ? '' : 's'}. Move those first.`,
      );
    }
    await client.query(
      `UPDATE user_roles SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND role_id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );
    const { rows } = await client.query(
      `UPDATE roles SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('role not found');
    return { ok: true };
  });
}

// --- who holds which role ----------------------------------------------------

export async function listRoleHolders(tenantId, { roleId = null, userId = null } = {}) {
  const { rows } = await query(
    `SELECT ur.id, ur.user_id, ur.role_id, ur.note, ur.created_at,
            u.name AS user_name, u.email AS user_email,
            r.name AS role_name
       FROM user_roles ur
       JOIN users u ON u.id = ur.user_id AND u.deleted_at IS NULL
       JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL
      WHERE ur.tenant_id = $1 AND ur.deleted_at IS NULL
        AND ($2::uuid IS NULL OR ur.role_id = $2)
        AND ($3::uuid IS NULL OR ur.user_id = $3)
      ORDER BY lower(r.name), lower(u.name)`,
    [tenantId, roleId, userId],
  );
  return rows.map(camelKeys);
}

export async function giveRole(tenantId, { userId, roleId, note = null, createdBy = null }) {
  const { rows } = await query(
    `INSERT INTO user_roles (tenant_id, user_id, role_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, role_id) WHERE deleted_at IS NULL
     DO UPDATE SET note = EXCLUDED.note, version = user_roles.version + 1, updated_at = now()
     RETURNING id, user_id, role_id, note`,
    [tenantId, userId, roleId, note, createdBy],
  );
  return camelKeys(rows[0]);
}

export async function takeRole(tenantId, id) {
  const { rows } = await query(
    `UPDATE user_roles SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('that was not there');
  return { ok: true };
}

// --- what Halo calls a team, and what we call it -----------------------------
//
// Halo's teams route tickets; these teams say who is accountable. They are
// not the same list and are not meant to be, so the join between them is a
// decision an administrator records rather than something a migration
// guessed. A row with a null team_id is "this Halo team maps to nothing
// here", which is a decision. No row at all is nobody having looked yet.

export async function listHaloTeamMap(tenantId) {
  const { rows } = await query(
    `SELECT m.id, m.halo_team_name, m.team_id, m.ignored, m.note, m.version,
            m.created_at, m.updated_at,
            t.name AS team_name
       FROM halo_team_map m
       LEFT JOIN teams t ON t.id = m.team_id AND t.deleted_at IS NULL
      WHERE m.tenant_id = $1 AND m.deleted_at IS NULL
      ORDER BY lower(m.halo_team_name)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// Several at once, in one transaction, because mapping fourteen teams is
// one decision made fourteen times and saving them one at a time is
// fourteen chances to be interrupted halfway.
//
// A row with `remove: true` puts that Halo team back to undecided, which
// is not the same as mapping it to nothing.
export async function saveHaloTeamMappings(tenantId, rows = []) {
  return tx(async (client) => {
    let saved = 0;
    let removed = 0;

    for (const row of rows) {
      const name = String(row.haloTeamName ?? '').trim();
      if (!name) continue;

      if (row.remove) {
        const { rowCount } = await client.query(
          `UPDATE halo_team_map SET deleted_at = now(), updated_at = now()
            WHERE tenant_id = $1 AND lower(halo_team_name) = lower($2)
              AND deleted_at IS NULL`,
          [tenantId, name],
        );
        removed += rowCount;
        continue;
      }

      await client.query(
        `INSERT INTO halo_team_map (tenant_id, halo_team_name, team_id, ignored, note)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, lower(halo_team_name)) WHERE deleted_at IS NULL
         DO UPDATE SET team_id = EXCLUDED.team_id,
                       ignored = EXCLUDED.ignored,
                       note = EXCLUDED.note,
                       version = halo_team_map.version + 1,
                       updated_at = now()`,
        [tenantId, name, row.ignored ? null : (row.teamId ?? null), row.ignored === true, row.note ?? null],
      );
      saved += 1;
    }

    return { saved, removed };
  });
}

// --- systems ----------------------------------------------------------------

// Alphabetical, not by position.
//
// Glyn, 07/12/2026: "systems in admin need to be sorted alphabetically."
// The position column stays, because other screens use these as an
// ordered picker, but the list somebody scans for a name is in the only
// order they can predict before they look.
export async function listSystems(tenantId, { includeRetired = true } = {}) {
  const { rows } = await query(
    `SELECT ${prefixed(SYSTEM_COLUMNS, 's')},
            t.name AS team_name,
            o.name AS owner_name,
            -- What a person would have to move before this system could
            -- be deleted, counted beside the links so the message can
            -- name both.
            (SELECT count(*)::integer FROM responsibilities rr
              WHERE rr.system_owner_id = s.id AND rr.deleted_at IS NULL) AS owner_named_count,
            (SELECT count(*)::integer FROM subject_systems x
              WHERE x.system_id = s.id AND x.deleted_at IS NULL) AS link_count,
            -- Where the how-to lives, which is a different question from
            -- what points at this system.
            (SELECT count(*)::integer FROM subject_links l
              WHERE l.subject_type = 'system' AND l.subject_id = s.id
                AND l.deleted_at IS NULL) AS knowledge_count,
            -- And the documents that name this system, which is a third
            -- question again: not what we wrote on the system record,
            -- but what somebody wrote elsewhere and filed against it.
            -- Split, because a how-to that is true everywhere and one
            -- written about a single client are read by different people
            -- for different reasons, and one number hides which you have.
            (SELECT count(*)::integer FROM subject_links l
               JOIN documents d ON d.id = l.subject_id AND d.deleted_at IS NULL
              WHERE l.subject_type = 'document' AND l.system_id = s.id
                AND l.deleted_at IS NULL AND d.scope = 'universal') AS universal_document_count,
            (SELECT count(*)::integer FROM subject_links l
               JOIN documents d ON d.id = l.subject_id AND d.deleted_at IS NULL
              WHERE l.subject_type = 'document' AND l.system_id = s.id
                AND l.deleted_at IS NULL AND d.scope = 'client') AS client_document_count
       FROM systems s
       LEFT JOIN teams t ON t.id = s.team_id AND t.deleted_at IS NULL
       LEFT JOIN users o ON o.id = s.owner_user_id AND o.deleted_at IS NULL
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL
        AND ($2::boolean OR s.retired_at IS NULL)
      ORDER BY lower(s.name)`,
    [tenantId, includeRetired],
  );
  return rows.map(camelKeys);
}

// The documents that name a system, named rather than counted, for the
// client half of that count: Knowledge is one screen and can be filtered,
// but a document written about one client lives on that client's page and
// there is no screen that lists them across all of them.
export async function systemDocuments(tenantId, systemId) {
  const { rows } = await query(
    `SELECT d.id, d.title, d.scope, d.status, d.client_id, d.updated_at,
            c.name AS client_name,
            td.name AS domain_name
       FROM subject_links l
       JOIN documents d ON d.id = l.subject_id AND d.deleted_at IS NULL
       LEFT JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
       LEFT JOIN technology_domains td ON td.id = d.domain_id AND td.deleted_at IS NULL
      WHERE l.tenant_id = $1 AND l.subject_type = 'document' AND l.system_id = $2
        AND l.deleted_at IS NULL
      ORDER BY d.scope, lower(COALESCE(c.name, '')), lower(d.title)`,
    [tenantId, systemId],
  );
  return rows.map(camelKeys);
}

export async function createSystem(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO systems (tenant_id, key, name, vendor, purpose, url,
                          category, team_id, owner_user_id, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             COALESCE($10, (SELECT COALESCE(max(position), 0) + 10
                              FROM systems WHERE tenant_id = $1 AND deleted_at IS NULL)))
     RETURNING ${SYSTEM_COLUMNS}`,
    [
      tenantId, data.key, data.name, data.vendor ?? null,
      data.purpose ?? null, data.url ?? null,
      blankToNull(data.category ?? null), blankToNull(data.teamId ?? null),
      blankToNull(data.ownerUserId ?? null),
      data.position ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

// Vendor, purpose, address, type and area can all be emptied, so each
// one takes a flag beside it rather than a COALESCE.
//
// This was COALESCE on all three, which quietly meant the opposite of
// what the screen does. The edit form sends `url: null` for a field
// somebody has cleared, COALESCE read that as "say nothing about the
// address", and the old one came back. Clearing a system's address was
// not a thing that failed: it was a thing that looked like it worked
// and did not, which is the worse of the two.
export async function updateSystem(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE systems
        SET name = COALESCE($4, name),
            vendor = CASE WHEN $5::boolean THEN $6 ELSE vendor END,
            purpose = CASE WHEN $7::boolean THEN $8 ELSE purpose END,
            url = CASE WHEN $9::boolean THEN $10 ELSE url END,
            -- Both can be emptied back to "nobody has said", same as
            -- the three above and for the same reason.
            category = CASE WHEN $11::boolean THEN $12 ELSE category END,
            team_id = CASE WHEN $13::boolean THEN $14::uuid ELSE team_id END,
            -- The owner can be emptied back to "nobody has said" too.
            -- Glyn, 09/12/2026: "I also need a field called system owner
            -- on the systems." Nobody has said for any of the fourteen,
            -- and a screen that cannot take the answer back is a screen
            -- people will not put a first answer into.
            owner_user_id = CASE WHEN $17::boolean THEN $18::uuid ELSE owner_user_id END,
            position = COALESCE($15, position),
            retired_at = CASE WHEN $16::boolean IS NULL THEN retired_at
                              WHEN $16::boolean THEN COALESCE(retired_at, now())
                              ELSE NULL END,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${SYSTEM_COLUMNS}`,
    [
      tenantId, id, version, data.name ?? null,
      said(data, 'vendor'), blankToNull(data.vendor ?? null),
      said(data, 'purpose'), blankToNull(data.purpose ?? null),
      said(data, 'url'), blankToNull(data.url ?? null),
      said(data, 'category'), blankToNull(data.category ?? null),
      said(data, 'teamId'), blankToNull(data.teamId ?? null),
      data.position ?? null,
      data.retired === undefined ? null : Boolean(data.retired),
      said(data, 'ownerUserId'), blankToNull(data.ownerUserId ?? null),
    ],
  );
  if (!rows[0]) {
    throw await noRowError('systems', tenantId, id, {
      thing: 'system', conflict: 'system changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// What is pointing at a system, named rather than counted. A count tells
// somebody they cannot delete it; this tells them where to go and change it.
export async function systemUsage(tenantId, systemId) {
  const { rows } = await query(
    `SELECT x.id, x.subject_type, x.subject_id, x.purpose,
            COALESCE(f.name, st.title, pt.name, pts.title, ots.title, c.name)
              AS subject_name
       FROM subject_systems x
       LEFT JOIN plan_features f
         ON x.subject_type = 'plan_feature' AND f.id = x.subject_id AND f.deleted_at IS NULL
       LEFT JOIN standards st
         ON x.subject_type = 'standard' AND st.id = x.subject_id AND st.deleted_at IS NULL
       LEFT JOIN process_templates pt
         ON x.subject_type = 'process_template' AND pt.id = x.subject_id AND pt.deleted_at IS NULL
       LEFT JOIN process_template_steps pts
         ON x.subject_type = 'process_template_step' AND pts.id = x.subject_id AND pts.deleted_at IS NULL
       LEFT JOIN onboarding_template_steps ots
         ON x.subject_type = 'onboarding_template_step' AND ots.id = x.subject_id AND ots.deleted_at IS NULL
       LEFT JOIN clients c
         ON x.subject_type = 'client' AND c.id = x.subject_id AND c.deleted_at IS NULL
      WHERE x.tenant_id = $1 AND x.system_id = $2 AND x.deleted_at IS NULL
      ORDER BY x.subject_type, lower(COALESCE(f.name, st.title, pt.name, pts.title, ots.title, c.name, ''))`,
    [tenantId, systemId],
  );
  return rows.map(camelKeys);
}

// Deleting a system is only allowed when nothing points at it. Anything
// else is a retirement: a system that was the evidence for a standard last
// year is part of why that standard says what it says, and removing it
// would leave the standard pointing at nothing with no trace of what it
// used to point at.
//
// Nothing is hard deleted here either. `deleted_at` keeps the row, and the
// unique index on key is qualified, so the same key can be used again.
export async function deleteSystem(tenantId, id) {
  return tx(async (client) => {
    const { rows: used } = await client.query(
      `SELECT (SELECT count(*)::integer FROM subject_systems
                WHERE tenant_id = $1 AND system_id = $2 AND deleted_at IS NULL) AS n,
              -- Its owner named on the RACI counts too. Deleting the
              -- system would leave those rows naming the owner of
              -- nothing, which reads as a party that no longer exists
              -- when what actually happened is that somebody deleted a
              -- system out from under them.
              (SELECT count(*)::integer FROM responsibilities
                WHERE tenant_id = $1 AND system_owner_id = $2
                  AND deleted_at IS NULL) AS owner_named`,
      [tenantId, id],
    );
    if (used[0].n > 0 || used[0].owner_named > 0) {
      const parts = [];
      if (used[0].n > 0) {
        parts.push(`named on ${used[0].n} thing${used[0].n === 1 ? '' : 's'}`);
      }
      if (used[0].owner_named > 0) {
        parts.push(`its owner is on ${used[0].owner_named} RACI row${used[0].owner_named === 1 ? '' : 's'}`);
      }
      throw new ConflictError(
        `That system is ${parts.join(', and ')}. Move those first, or retire it instead.`,
      );
    }
    const { rows } = await client.query(
      `UPDATE systems SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id, name`,
      [tenantId, id],
    );
    if (!rows[0]) throw new NotFoundError('system not found');
    return { ok: true, name: rows[0].name };
  });
}

// --- who is accountable and responsible -------------------------------------

export async function listFor(tenantId, subjectType, subjectId) {
  const { rows } = await query(
    `SELECT ${prefixed(RESPONSIBILITY_COLUMNS, 'r')},
            ${RESPONSIBILITY_NAMES}
       FROM responsibilities r
       ${RESPONSIBILITY_JOINS}
      WHERE r.tenant_id = $1 AND r.subject_type = $2 AND r.subject_id = $3
        AND r.deleted_at IS NULL`,
    [tenantId, subjectType, subjectId],
  );
  return rows.map(camelKeys);
}

// Every subject of a type at once, so a list screen does one query rather
// than one per row.
export async function listForMany(tenantId, subjectType, subjectIds = []) {
  if (!subjectIds.length) return new Map();
  const { rows } = await query(
    `SELECT ${prefixed(RESPONSIBILITY_COLUMNS, 'r')},
            ${RESPONSIBILITY_NAMES}
       FROM responsibilities r
       ${RESPONSIBILITY_JOINS}
      WHERE r.tenant_id = $1 AND r.subject_type = $2
        AND r.subject_id = ANY($3::uuid[]) AND r.deleted_at IS NULL`,
    [tenantId, subjectType, subjectIds],
  );
  const bySubject = new Map();
  for (const row of rows.map(camelKeys)) {
    const key = String(row.subjectId);
    if (!bySubject.has(key)) bySubject.set(key, []);
    bySubject.get(key).push(row);
  }
  return bySubject;
}

// Setting accountable replaces whoever held it, in one transaction, because
// there is only ever one. Responsible is added alongside the others.
export async function set(tenantId, {
  subjectType, subjectId, kind, teamId, roleId, userId,
  relation, systemOwnerId, note, createdBy,
}) {
  return tx(async (client) => {
    let replaced = null;
    if (kind === 'accountable') {
      const { rows } = await client.query(
        `UPDATE responsibilities SET deleted_at = now(), updated_at = now()
          WHERE tenant_id = $1 AND subject_type = $2 AND subject_id = $3
            AND kind = 'accountable' AND deleted_at IS NULL
          RETURNING team_id, role_id, user_id, relation, system_owner_id`,
        [tenantId, subjectType, subjectId],
      );
      replaced = rows[0] ? camelKeys(rows[0]) : null;
    }

    // Naming the same party twice in the same column is the screen asking
    // again rather than a mistake, so the note is taken as the newer
    // answer and nothing fails. The unique indexes still refuse two rows.
    const { rows } = await client.query(
      `INSERT INTO responsibilities
         (tenant_id, subject_type, subject_id, kind, team_id, role_id, user_id,
          relation, system_owner_id, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING ${RESPONSIBILITY_COLUMNS}`,
      [
        tenantId, subjectType, subjectId, kind,
        teamId ?? null, roleId ?? null, userId ?? null,
        relation ?? null, systemOwnerId ?? null,
        note ?? null, createdBy ?? null,
      ],
    );
    return { entry: camelKeys(rows[0]), replaced };
  });
}

export async function remove(tenantId, id) {
  const { rows } = await query(
    `UPDATE responsibilities SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('that was not there');
  return { ok: true };
}

// --- which systems the work happens in --------------------------------------

export async function systemsFor(tenantId, subjectType, subjectId) {
  const { rows } = await query(
    `SELECT x.id, x.subject_type, x.subject_id, x.system_id, x.purpose, x.deleted_at,
            s.name AS system_name, s.vendor, s.url, s.retired_at
       FROM subject_systems x
       JOIN systems s ON s.id = x.system_id AND s.deleted_at IS NULL
      WHERE x.tenant_id = $1 AND x.subject_type = $2 AND x.subject_id = $3
        AND x.deleted_at IS NULL
      ORDER BY lower(s.name)`,
    [tenantId, subjectType, subjectId],
  );
  return rows.map(camelKeys);
}

export async function systemsForMany(tenantId, subjectType, subjectIds = []) {
  if (!subjectIds.length) return new Map();
  const { rows } = await query(
    `SELECT x.id, x.subject_id, x.system_id, x.purpose,
            s.name AS system_name, s.vendor, s.url, s.retired_at
       FROM subject_systems x
       JOIN systems s ON s.id = x.system_id AND s.deleted_at IS NULL
      WHERE x.tenant_id = $1 AND x.subject_type = $2
        AND x.subject_id = ANY($3::uuid[]) AND x.deleted_at IS NULL
      ORDER BY lower(s.name)`,
    [tenantId, subjectType, subjectIds],
  );
  const bySubject = new Map();
  for (const row of rows.map(camelKeys)) {
    const key = String(row.subjectId);
    if (!bySubject.has(key)) bySubject.set(key, []);
    bySubject.get(key).push(row);
  }
  return bySubject;
}

export async function linkSystem(tenantId, { subjectType, subjectId, systemId, purpose, createdBy }) {
  const { rows } = await query(
    `INSERT INTO subject_systems (tenant_id, subject_type, subject_id, system_id, purpose, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (subject_type, subject_id, system_id) WHERE deleted_at IS NULL
     DO UPDATE SET purpose = EXCLUDED.purpose
     RETURNING id, subject_type, subject_id, system_id, purpose`,
    [tenantId, subjectType, subjectId, systemId, purpose ?? null, createdBy ?? null],
  );
  return camelKeys(rows[0]);
}

export async function unlinkSystem(tenantId, id) {
  const { rows } = await query(
    `UPDATE subject_systems SET deleted_at = now()
      WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    [tenantId, id],
  );
  if (!rows[0]) throw new NotFoundError('that link was not there');
  return { ok: true };
}

// --- the register -----------------------------------------------------------
//
// Every thing anybody can be named against, from six tables in one query,
// so the RACI screen is two round trips rather than seven. A UNION rather
// than six calls because the screen wants them interleaved and sorted
// together, and sorting six lists in JavaScript to then merge them is the
// same work done twice.
//
// `context` is what the item hangs off: the band for a plan inclusion, the
// domain for a standard, the process for a step. Without it a table of 300
// rows has four things called "Review" in it and no way to tell them apart.
//
// Clients are deliberately left out by default. A client is a thing
// somebody is accountable for, and including all of them would bury the
// forty things the firm actually runs under four hundred account names.
export async function listRegisterItems(tenantId, { includeClients = false } = {}) {
  const { rows } = await query(
    `SELECT 'plan_feature' AS subject_type, f.id AS subject_id, f.name AS name,
            g.name AS context, f.position AS position
       FROM plan_features f
       LEFT JOIN plan_feature_groups g ON g.id = f.group_id AND g.deleted_at IS NULL
      WHERE f.tenant_id = $1 AND f.deleted_at IS NULL

      UNION ALL
     SELECT 'standard', s.id, s.title, d.name, s.position
       FROM standards s
       LEFT JOIN technology_domains d ON d.id = s.domain_id AND d.deleted_at IS NULL
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL

      UNION ALL
     SELECT 'process_template', p.id, p.name, p.category, 0
       FROM process_templates p
      WHERE p.tenant_id = $1 AND p.deleted_at IS NULL

      UNION ALL
     SELECT 'process_template_step', ps.id, ps.title, p.name, ps.position
       FROM process_template_steps ps
       JOIN process_templates p ON p.id = ps.template_id AND p.deleted_at IS NULL
      WHERE ps.tenant_id = $1 AND ps.deleted_at IS NULL

      UNION ALL
     SELECT 'onboarding_template_step', os.id, os.title, o.name, os.position
       FROM onboarding_template_steps os
       JOIN onboarding_templates o ON o.id = os.template_id AND o.deleted_at IS NULL
      WHERE os.tenant_id = $1 AND os.deleted_at IS NULL

      UNION ALL
     SELECT 'client', c.id, c.name, 'Client', 0
       FROM clients c
      WHERE $2::boolean AND c.tenant_id = $1 AND c.deleted_at IS NULL AND NOT c.is_self

      ORDER BY context NULLS LAST, position, name`,
    [tenantId, includeClients],
  );
  return rows.map(camelKeys);
}

// Every responsibility the tenant holds, of every kind, with the names
// resolved. One query, because the register needs all of them and asking
// per subject is three hundred queries for one screen.
export async function listAllResponsibilities(tenantId) {
  const { rows } = await query(
    `SELECT ${prefixed(RESPONSIBILITY_COLUMNS, 'r')},
            ${RESPONSIBILITY_NAMES}
       FROM responsibilities r
       ${RESPONSIBILITY_JOINS}
      WHERE r.tenant_id = $1 AND r.deleted_at IS NULL`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// The clients one person is the account manager or the TAM of, and the
// systems they own, so "mine" can reach a row that named the position
// rather than the person. Three small lists rather than three booleans,
// because a row about one client is only that person's when it is their
// client, and a flag cannot tell the register which.
export async function positionsHeldBy(tenantId, userId) {
  const [clients, systems] = await Promise.all([
    query(
      `SELECT id, account_manager_user_id, tam_user_id
         FROM clients
        WHERE tenant_id = $1 AND deleted_at IS NULL
          AND (account_manager_user_id = $2 OR tam_user_id = $2)`,
      [tenantId, userId],
    ),
    query(
      `SELECT id FROM systems
        WHERE tenant_id = $1 AND owner_user_id = $2 AND deleted_at IS NULL`,
      [tenantId, userId],
    ),
  ]);

  return {
    managesClients: clients.rows
      .filter((r) => String(r.account_manager_user_id ?? '') === String(userId))
      .map((r) => r.id),
    tamClients: clients.rows
      .filter((r) => String(r.tam_user_id ?? '') === String(userId))
      .map((r) => r.id),
    ownsSystems: systems.rows.map((r) => r.id),
  };
}

// The roles one person holds, so "mine" can reach a row that named the
// role rather than the person.
export async function rolesHeldBy(tenantId, userId) {
  const { rows } = await query(
    `SELECT ur.role_id, r.name AS role_name, r.key AS role_key
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL
      WHERE ur.tenant_id = $1 AND ur.user_id = $2 AND ur.deleted_at IS NULL
      ORDER BY r.position, lower(r.name)`,
    [tenantId, userId],
  );
  return rows.map(camelKeys);
}
