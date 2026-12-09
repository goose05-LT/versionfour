// clients. The spine: every other table added from here carries a client_id,
// and entitlement is checked against this table on every read.

import {
  query, tx, camelKeys, noRowError, ConflictError, NotFoundError,
} from '../db.js';
import { visibilityClause } from './visibility.js';

const COLUMNS = `
  id, tenant_id, halo_id, is_self, name, top_level_id, top_level_name,
  status, archived_at, archived_by, halo_inactive, stopped, is_vip, is_account,
  itglue_id, xero_id, xero_tenant_id, accounts_id,
  customer_type, customer_type_name,
  team_id, account_manager_user_id, tam_user_id,
  account_manager_source, halo_account_manager_user_id, halo_account_manager_at,
  body, source, last_synced_at,
  version, created_at, updated_at, deleted_at
`;

// The shape planImport compares against. Kept narrow on purpose: the plan
// only needs what the import can change.
const IMPORT_COLUMNS = `
  id, halo_id, name, top_level_id, top_level_name, status,
  halo_inactive, stopped, is_vip, is_account,
  itglue_id, xero_id, xero_tenant_id, accounts_id,
  customer_type, customer_type_name, version
`;

// The rows the client import may create, rename, archive or report as
// missing. Our own company is not one of them and never will be: the
// matcher must not be able to reach it. See migration 041.
export async function listForImport(tenantId) {
  const { rows } = await query(
    `SELECT ${IMPORT_COLUMNS} FROM clients
      WHERE tenant_id = $1 AND deleted_at IS NULL AND NOT is_self`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// The rows anything may be pulled INTO. A different question from the
// one above, and the difference is the whole of the self link: the
// client record is ours, the sites, people and assets hanging off it
// are Halo's.
//
// Our own company is in this list only once somebody has linked it. A
// self row with no halo_id has nothing to sweep for and must not be
// swept for, or a contact sweep asks Halo about null.
export async function listForPull(tenantId) {
  const { rows } = await query(
    `SELECT ${IMPORT_COLUMNS}, is_self FROM clients
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND (NOT is_self OR halo_id IS NOT NULL)`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

export async function list(tenantId, filters = {}) {
  const {
    status = null,
    topLevelId = null,
    search = null,
    includeArchived = false,
    teamId = null,
    accountManagerId = null,
    mine = null,
    // Which clients the person asking is allowed to see. Not a filter
    // in the sense the others are: a filter is somebody narrowing a
    // list they could have had in full, and this is the part of the
    // list that was never theirs. It is in the same WHERE because that
    // is the only way the count, the pages and the rows agree.
    access = null,
    limit = 500,
    offset = 0,
  } = filters;

  // Every column is written with its table. The query joins teams and users,
  // and both of those have a `status` and a `name` of their own, so an
  // unqualified column is an ambiguous-column error waiting for whoever adds
  // the next join.
  // The tenant's own company is not in the client list, in any
  // filter, in any count, or in any picker built on this. It is a
  // clients row so that documents and assets work on it, and that is
  // the whole of why it is one.
  //
  // In the WHERE rather than behind an option, because an option is
  // something somebody has to remember and this failure is silent: a
  // list of 66 where there are 65 clients is us in a list we are
  // meant to be outside.
  const where = ['c.tenant_id = $1', 'c.deleted_at IS NULL', 'NOT c.is_self'];
  const params = [tenantId];
  // replaceAll, not replace: a clause that uses the same parameter twice,
  // such as the search below, would otherwise leave a literal $N behind.
  const add = (clause, value) => {
    params.push(value);
    where.push(clause.replaceAll('$N', '$' + params.length));
  };

  const visible = visibilityClause(access, 'c.id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  if (status) add('c.status = $N', status);
  else if (!includeArchived) where.push(`c.status <> 'archived'`);

  if (topLevelId !== null) add('c.top_level_id = $N', topLevelId);
  if (search) add(`(c.name ILIKE '%' || $N || '%' OR c.accounts_id ILIKE '%' || $N || '%')`, search);

  // An MSP's teams look after different clients. Without these the screen is
  // 65 rows and everybody scrolls past the 60 that are not theirs.
  //
  // 'none' is a real filter, not a missing one: the clients nobody has taken
  // responsibility for are the ones worth finding.
  if (teamId === 'none') where.push('c.team_id IS NULL');
  else if (teamId) add('c.team_id = $N', teamId);

  if (accountManagerId === 'none') where.push('c.account_manager_user_id IS NULL');
  else if (accountManagerId) add('c.account_manager_user_id = $N', accountManagerId);

  // Mine means any of the ways somebody is attached to a client, not only
  // the one the screen happens to be showing.
  if (mine) add('(c.account_manager_user_id = $N OR c.tam_user_id = $N)', mine);

  params.push(Math.min(Math.max(Number(limit) || 500, 1), 2000));
  params.push(Math.max(Number(offset) || 0, 0));

  const { rows } = await query(
    `SELECT ${COLUMNS.trim().split(/\s*,\s*/).map((c) => `c.${c}`).join(', ')},
            t.name AS team_name,
            am.name AS account_manager_name,
            tam.name AS tam_name,
            -- What Halo says, always, beside what is actually set. They
            -- are the same on every client nobody has typed over, and
            -- where they differ that is a conflict for a person rather
            -- than a thing the import gets to settle by being newer.
            ham.name AS halo_account_manager_name
       FROM clients c
       LEFT JOIN teams t ON t.id = c.team_id AND t.deleted_at IS NULL
       LEFT JOIN users am ON am.id = c.account_manager_user_id
       LEFT JOIN users tam ON tam.id = c.tam_user_id
       LEFT JOIN users ham ON ham.id = c.halo_account_manager_user_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.status, lower(c.name)
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows.map(camelKeys);
}

// Who looks after whom, for the filter bar and for a count of the clients
// nobody has claimed.
export async function ownershipOptions(tenantId, access = null) {
  // Every count here is a count of clients, so every one of them is
  // narrowed the same way the list is. The clause is built once and
  // used three times with the same parameter position, which is why
  // each query takes the same two parameters whether it needs the
  // second or not.
  const ids = [];
  const visible = visibilityClause(access, 'c.id', (value) => {
    ids.push(value);
    return '$2';
  });
  const andVisible = visible ? `AND ${visible}` : '';
  const params = [tenantId, ...ids];

  const { rows: teams } = await query(
    `SELECT t.id, t.name, count(c.id)::integer AS n
       FROM teams t
       LEFT JOIN clients c ON c.team_id = t.id AND c.deleted_at IS NULL
                          AND c.status <> 'archived' ${andVisible}
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
      GROUP BY t.id, t.name, t.position
      ORDER BY t.position, lower(t.name)`,
    params,
  );

  const { rows: managers } = await query(
    `SELECT u.id, u.name, count(c.id)::integer AS n
       FROM users u
       JOIN clients c ON c.account_manager_user_id = u.id AND c.deleted_at IS NULL
                     AND c.status <> 'archived' ${andVisible}
      WHERE u.tenant_id = $1 AND u.deleted_at IS NULL
      GROUP BY u.id, u.name
      ORDER BY lower(u.name)`,
    params,
  );

  const { rows: unclaimed } = await query(
    `SELECT count(*) FILTER (WHERE c.team_id IS NULL)::integer AS no_team,
            count(*) FILTER (WHERE c.account_manager_user_id IS NULL)::integer AS no_manager
       FROM clients c
      WHERE c.tenant_id = $1 AND c.deleted_at IS NULL AND NOT c.is_self
        AND c.status <> 'archived' ${andVisible}`,
    params,
  );

  return {
    teams: teams.map(camelKeys),
    accountManagers: managers.map(camelKeys),
    ...camelKeys(unclaimed[0]),
  };
}

// Who looks after this client. The team and the TAM are ours alone: Halo
// does not know about Lindentech's teams and has no field for a TAM.
//
// The account manager is the one Halo does carry, so typing one here also
// records that a person typed it. From then on the import writes what Halo
// says to its own column and leaves this one alone, which is the house
// rule in the one place it can be enforced. Clearing it back to nobody
// hands it back: source goes null and the next import may fill it again.
export async function setOwnership(tenantId, id, data, version) {
  const { rows } = await query(
    `UPDATE clients
        SET team_id = CASE WHEN $4::boolean THEN $5::uuid ELSE team_id END,
            account_manager_user_id = CASE WHEN $6::boolean THEN $7::uuid ELSE account_manager_user_id END,
            account_manager_source = CASE
              WHEN NOT $6::boolean THEN account_manager_source
              WHEN $7::uuid IS NULL THEN NULL
              ELSE 'hand' END,
            tam_user_id = CASE WHEN $8::boolean THEN $9::uuid ELSE tam_user_id END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [
      tenantId, id, version,
      Object.prototype.hasOwnProperty.call(data, 'teamId'), data.teamId ?? null,
      Object.prototype.hasOwnProperty.call(data, 'accountManagerUserId'), data.accountManagerUserId ?? null,
      Object.prototype.hasOwnProperty.call(data, 'tamUserId'), data.tamUserId ?? null,
    ],
  );
  if (!rows[0]) {
    throw await noRowError('clients', tenantId, id, {
      thing: 'client', conflict: 'client changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// What Halo says the account manager is, for every client it named one
// on. Written in one statement rather than per client, because this runs
// inside the client import and sixty round trips for sixty clients is the
// import getting slower every time a client is added.
//
// Two columns move and one may. halo_account_manager_user_id and
// halo_account_manager_at always take what Halo said, so the screen can
// show a disagreement. The live column only moves where nobody has typed
// over it, which is what account_manager_source is for.
//
// Pairs is [{ clientId, userId }], userId already resolved from the Halo
// agent id by the caller. A client Halo named nobody on is not in the
// list and is not touched: absent is not empty, and "Halo did not say"
// must never clear an answer somebody has.
export async function setHaloAccountManagers(tenantId, pairs = []) {
  if (!pairs.length) return { seen: 0, adopted: 0, conflicts: 0 };

  const clientIds = pairs.map((p) => p.clientId);
  const userIds = pairs.map((p) => p.userId);

  const { rows } = await query(
    `UPDATE clients c
        SET halo_account_manager_user_id = v.user_id,
            halo_account_manager_at = now(),
            account_manager_user_id = CASE
              WHEN c.account_manager_source = 'hand' THEN c.account_manager_user_id
              ELSE v.user_id END,
            account_manager_source = CASE
              WHEN c.account_manager_source = 'hand' THEN 'hand'
              ELSE 'halo' END,
            updated_at = now()
       FROM (SELECT unnest($2::uuid[]) AS client_id,
                    unnest($3::uuid[]) AS user_id) v
      WHERE c.tenant_id = $1 AND c.id = v.client_id AND c.deleted_at IS NULL
      RETURNING c.id, c.account_manager_source,
                c.account_manager_user_id, c.halo_account_manager_user_id`,
    [tenantId, clientIds, userIds],
  );

  let adopted = 0;
  let conflicts = 0;
  for (const row of rows) {
    if (row.account_manager_source === 'halo') adopted += 1;
    else if (String(row.account_manager_user_id ?? '')
             !== String(row.halo_account_manager_user_id ?? '')) conflicts += 1;
  }
  return { seen: rows.length, adopted, conflicts };
}

// The chips above the client list. Entitlement applies here too: a
// person who can see three clients being told there are sixty five has
// been told how many clients Lindentech has, which is the number the
// list was hiding.
export async function counts(tenantId, access = null) {
  const params = [tenantId];
  const where = ['tenant_id = $1', 'deleted_at IS NULL', 'NOT is_self'];
  const visible = visibilityClause(access, 'id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  const { rows } = await query(
    `SELECT status, count(*)::integer AS n
       FROM clients WHERE ${where.join(' AND ')}
      GROUP BY status`,
    params,
  );
  const out = { active: 0, inactive: 0, archived: 0, total: 0 };
  for (const row of rows) {
    out[row.status] = row.n;
    out.total += row.n;
  }
  return out;
}

// Which of these ids are real clients. Never trust a computed value
// from the client includes the list of things it names: an entitlement
// list made of ids nobody checked is a list that looks like a
// permission and is not one.
//
// Our own company is not a client and cannot be named. See migration
// 048 for why it sits outside entitlement entirely.
export async function existingIds(tenantId, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return new Set();
  const { rows } = await query(
    `SELECT id FROM clients
      WHERE tenant_id = $1 AND id = ANY($2::uuid[])
        AND deleted_at IS NULL AND NOT is_self`,
    [tenantId, ids],
  );
  return new Set(rows.map((row) => row.id));
}

export async function findById(tenantId, id) {
  const { rows } = await query(
    // The four names the list already resolves, resolved here too. The
    // client page was drawing "Account manager: nobody" on clients that
    // had one, because this query returned the id and the screen reads
    // the name. Halo's answer comes with them, so the page can say when
    // the two disagree rather than only showing whichever won.
    `SELECT ${COLUMNS.trim().split(/\s*,\s*/).map((c) => `c.${c}`).join(', ')},
            t.name AS team_name,
            am.name AS account_manager_name,
            tam.name AS tam_name,
            ham.name AS halo_account_manager_name
       FROM clients c
       LEFT JOIN teams t ON t.id = c.team_id AND t.deleted_at IS NULL
       LEFT JOIN users am ON am.id = c.account_manager_user_id
       LEFT JOIN users tam ON tam.id = c.tam_user_id
       LEFT JOIN users ham ON ham.id = c.halo_account_manager_user_id
      WHERE c.tenant_id = $1 AND c.id = $2 AND c.deleted_at IS NULL`,
    [tenantId, id],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function topLevelsInUse(tenantId, access = null) {
  const params = [tenantId];
  const where = ['tenant_id = $1', 'deleted_at IS NULL', 'top_level_id IS NOT NULL'];
  const visible = visibilityClause(access, 'id', (value) => {
    params.push(value);
    return '$' + params.length;
  });
  if (visible) where.push(visible);

  const { rows } = await query(
    `SELECT top_level_id, top_level_name, count(*)::integer AS n
       FROM clients
      WHERE ${where.join(' AND ')}
      GROUP BY top_level_id, top_level_name
      ORDER BY top_level_name`,
    params,
  );
  return rows.map(camelKeys);
}

const WRITE_FIELDS = [
  'name', 'topLevelId', 'topLevelName', 'haloInactive', 'stopped',
  'isVip', 'isAccount', 'itglueId', 'xeroId', 'xeroTenantId', 'accountsId',
  'customerType', 'customerTypeName',
];

function valuesFor(client) {
  return [
    client.name,
    client.topLevelId,
    client.topLevelName,
    client.haloInactive,
    client.stopped,
    client.isVip,
    client.isAccount,
    client.itglueId,
    client.xeroId,
    client.xeroTenantId,
    client.accountsId,
    client.customerType,
    client.customerTypeName,
    JSON.stringify(client.body ?? {}),
  ];
}

// Applies a plan from domain/clientImport in one transaction, so a half
// applied import is not a state anybody can be looking at.
//
// It does exactly what the plan says and nothing more. No deletes, no
// archiving: those are human decisions and a sync must never make them.
//
// Every write here also carries AND NOT is_self. The plan is built from
// listForImport, which excludes our own company, so this should never
// matter. It is here because "should never" is how our own company gets
// renamed by a 3am sync the week somebody changes the filter, and the
// insert is covered by clients_halo_id_key doing nothing on conflict.
export async function applyImportPlan(tenantId, plan) {
  return tx(async (client) => {
    const applied = { created: 0, updated: 0 };
    const syncedAt = new Date();

    for (const row of plan.create) {
      await client.query(
        `INSERT INTO clients
           (tenant_id, halo_id, name, top_level_id, top_level_name, halo_inactive,
            stopped, is_vip, is_account, itglue_id, xero_id, xero_tenant_id,
            accounts_id, customer_type, customer_type_name, body, status, source, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'halo', $18)
         ON CONFLICT DO NOTHING`,
        [tenantId, row.client.haloId, ...valuesFor(row.client), row.status, syncedAt],
      );
      applied.created += 1;
    }

    for (const row of plan.update) {
      await client.query(
        `UPDATE clients
            SET name = $3, top_level_id = $4, top_level_name = $5, halo_inactive = $6,
                stopped = $7, is_vip = $8, is_account = $9, itglue_id = $10,
                xero_id = $11, xero_tenant_id = $12, accounts_id = $13,
                customer_type = $14, customer_type_name = $15, body = $16,
                status = $17, last_synced_at = $18,
                version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND halo_id = $2 AND deleted_at IS NULL
            AND status <> 'archived' AND NOT is_self`,
        [tenantId, row.client.haloId, ...valuesFor(row.client), row.status, syncedAt],
      );
      applied.updated += 1;
    }

    // Touched so the screen can say when a client was last confirmed against
    // Halo, even on a run where nothing about it changed.
    if (plan.unchanged.length > 0) {
      await client.query(
        `UPDATE clients SET last_synced_at = $2
          WHERE tenant_id = $1 AND halo_id = ANY($3::integer[]) AND deleted_at IS NULL
            AND NOT is_self`,
        [tenantId, syncedAt, plan.unchanged.map((r) => r.client.haloId)],
      );
    }

    return { ...applied, syncedAt };
  });
}

// A person's decision, never a sync's.
export async function archive(tenantId, id, version, userId) {
  const { rows } = await query(
    `UPDATE clients
        SET status = 'archived', archived_at = now(), archived_by = $4,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, version, userId],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

export async function unarchive(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE clients
        SET status = CASE WHEN halo_inactive THEN 'inactive' ELSE 'active' END,
            archived_at = NULL, archived_by = NULL,
            version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
        AND status = 'archived'
      RETURNING ${COLUMNS}`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

// Separate, later, explicitly confirmed, and still not a hard delete.
// Documentation that can vanish without trace is not documentation.
export async function softDelete(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE clients SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id, name`,
    [tenantId, id, version],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}

async function explainWriteFailure(tenantId, id) {
  const current = await findById(tenantId, id);
  if (!current) throw new NotFoundError('Client not found');
  throw new ConflictError('This client was changed by somebody else. Reload and try again.');
}

export { WRITE_FIELDS };

// The tenant's own company. Found by the flag rather than by name,
// because a tenant may rename itself and the flag is the fact.
export async function findSelf(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM clients
      WHERE tenant_id = $1 AND is_self AND deleted_at IS NULL`,
    [tenantId],
  );
  return camelKeys(rows[0]) ?? null;
}

// Created once, when a tenant is provisioned.
//
// Deliberately not an upsert and deliberately no halo_id: the unique
// index allows one per tenant and the check constraint refuses an
// imported one, so a second call fails loudly rather than quietly
// giving a tenant two answers to who it is.
export async function createSelf(tenantId, { name }) {
  const { rows } = await query(
    `INSERT INTO clients (tenant_id, name, is_self, status, source)
     VALUES ($1, $2, true, 'active', 'self')
     RETURNING ${COLUMNS}`,
    [tenantId, String(name).trim()],
  );
  return camelKeys(rows[0]);
}

// Who a client is in Halo. One function for every client, our own
// company included.
//
// Glyn, 26/11/2026: "someone might add a client manually and link later
// when they move to HaloPSA." That is the ordinary case, not an edge
// one: a client is documented here before the PSA record exists, and
// when it does exist the two have to become one row rather than two.
//
// Typed, never matched. The id arrives from somebody who picked it on
// screen, and `null` takes the link away again.
//
// source is left alone on purpose. A client somebody typed in is still
// a client somebody typed in; linking says where to read from, not
// where the row came from. What changes is the future: from now on the
// import can see this row, and the screen says so before you agree.
export async function setHaloLink(tenantId, id, haloId, version) {
  // Checked before the update so the message can name the other
  // client. The unique index would refuse it anyway, with a sentence
  // nobody outside this file can read.
  if (haloId !== null) {
    const { rows: taken } = await query(
      `SELECT id, name FROM clients
        WHERE tenant_id = $1 AND halo_id = $2 AND id <> $3 AND deleted_at IS NULL`,
      [tenantId, haloId, id],
    );
    if (taken.length > 0) {
      throw new ConflictError(
        `Halo client ${haloId} is already ${taken[0].name} here. One Halo client is one client.`,
      );
    }
  }

  const { rows } = await query(
    `UPDATE clients
        SET halo_id = $3, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $4 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, id, haloId, version],
  );
  if (rows.length === 0) await explainWriteFailure(tenantId, id);
  return camelKeys(rows[0]);
}
