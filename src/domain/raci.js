// The RACI register: everything anybody can be named against, in one
// table, with who is named and how it reached them.
//
// Pure. No database, no network.
//
// The per subject screens already answer "who does this one thing". The
// question this file answers is the other direction, and it is the one
// people actually ask: what am I on the hook for, and who is on the hook
// for the rest. Those are the same rows read the other way round, so this
// does no fetching of its own: it is handed the items and the entries and
// shapes them.
//
// Two rules it holds that the per subject screens do not need:
//
//   A thing with nobody accountable is a gap. A thing with nobody
//   informed is not. Consulted and informed carry no rule, so an empty
//   column there is an answer rather than a hole, and the gap count never
//   counts them.
//
//   Mine is not one thing. A row can reach a person because they were
//   named, because they hold the role that was named, or because they are
//   in the team that was named. All three are real, and they are not the
//   same strength of claim: being named is a fact about you, being in the
//   team is a fact about forty things you have never read. So the register
//   keeps them apart and lets the screen say which.

import {
  KINDS, nameOf, whoKind, holderOf,
} from './accountability.js';

// What can be named against, and what to call it on a screen. The keys
// match responsibilities.subject_type, which the database constrains.
export const SUBJECT_KINDS = Object.freeze([
  { key: 'plan_feature', name: 'Plan inclusion', plural: 'Plan inclusions' },
  { key: 'standard', name: 'Standard', plural: 'Standards' },
  { key: 'process_template', name: 'Process', plural: 'Processes' },
  { key: 'process_template_step', name: 'Process step', plural: 'Process steps' },
  { key: 'onboarding_template_step', name: 'Onboarding step', plural: 'Onboarding steps' },
  { key: 'client', name: 'Client', plural: 'Clients' },
]);

const SUBJECT_BY_KEY = new Map(SUBJECT_KINDS.map((s) => [s.key, s]));
const SUBJECT_ORDER = new Map(SUBJECT_KINDS.map((s, i) => [s.key, i]));

export function subjectName(key) {
  return SUBJECT_BY_KEY.get(key)?.name ?? key;
}

// --- who ---------------------------------------------------------------------

// One stable key per person, role or team, so the same party in three rows
// is recognised as one party. The prefix is part of the key because a team
// and a role can share an id across tables in a way nothing should rely on.
export function whoKey(entry) {
  if (!entry) return null;
  if (entry.userId) return `user:${entry.userId}`;
  if (entry.roleId) return `role:${entry.roleId}`;
  if (entry.teamId) return `team:${entry.teamId}`;
  // A position is one party across every row that names it, which is what
  // makes "the account manager is accountable for eleven things" a
  // sentence the directory can say. The sixty people holding it on sixty
  // clients are not sixty parties here.
  if (entry.relation) return `relation:${entry.relation}`;
  if (entry.systemOwnerId) return `system:${entry.systemOwnerId}`;
  return null;
}

function emptyIdentity() {
  return {
    userId: null,
    teamId: null,
    roleIds: [],
    keys: new Set(),
    managedClientIds: new Set(),
    tamClientIds: new Set(),
    ownedSystemIds: new Set(),
  };
}

// Everything that counts as "me". A person is themself, every role they
// hold, the one team they are in, the positions they hold on clients and
// the systems they own. Passed in rather than read, so the rules are
// testable and so a screen can ask the same question about somebody else.
//
// The client ids are kept rather than a plain "yes, I am an account
// manager", because a row about one client should reach whoever manages
// that client and nobody else. The bare fact is still needed for the
// tenant wide rows, where "the account manager is accountable for the
// monthly report" really does reach every account manager there is.
export function identityOf(user, {
  roles = [], managesClients = [], tamClients = [], ownsSystems = [],
} = {}) {
  if (!user) return emptyIdentity();
  const roleIds = roles.map((r) => String(r.roleId ?? r.id)).filter(Boolean);
  const keys = new Set([`user:${user.id}`]);
  for (const roleId of roleIds) keys.add(`role:${roleId}`);
  if (user.teamId) keys.add(`team:${user.teamId}`);

  const managedClientIds = new Set(managesClients.map(String));
  const tamClientIds = new Set(tamClients.map(String));
  const ownedSystemIds = new Set(ownsSystems.map(String));
  if (managedClientIds.size) keys.add('relation:account_manager');
  if (tamClientIds.size) keys.add('relation:tam');
  for (const systemId of ownedSystemIds) keys.add(`system:${systemId}`);

  return {
    userId: String(user.id),
    teamId: user.teamId ? String(user.teamId) : null,
    roleIds,
    managedClientIds,
    tamClientIds,
    ownedSystemIds,
    keys,
  };
}

// How a row reached somebody, or null where it did not. Five separate
// facts rather than one boolean, because "I was named" and "my team was
// named" are different news.
//
// `item` is the thing the entry is against, and it only matters for a
// position: a row about one client reaches whoever holds that position on
// that client, and a tenant wide row reaches everybody who holds it
// anywhere. Optional, so the old two argument call still answers the
// three questions that never needed it.
export function reaches(entry, identity, item = null) {
  if (!entry || !identity) return null;
  if (identity.userId && String(entry.userId ?? '') === identity.userId) return 'name';
  if (entry.roleId && identity.roleIds.includes(String(entry.roleId))) return 'role';

  if (entry.relation) {
    const held = entry.relation === 'tam' ? identity.tamClientIds : identity.managedClientIds;
    if (!held?.size) return null;
    if (item?.subjectType !== 'client') return 'position';
    return held.has(String(item.subjectId)) ? 'position' : null;
  }

  if (entry.systemOwnerId) {
    return identity.ownedSystemIds?.has(String(entry.systemOwnerId)) ? 'system' : null;
  }

  if (entry.teamId && identity.teamId && String(entry.teamId) === identity.teamId) return 'team';
  return null;
}

// --- the register ------------------------------------------------------------

function sortedEntries(entries) {
  const RANK = {
    team: 0, role: 1, position: 2, system: 3, person: 4,
  };
  return [...entries].sort((a, b) => (
    (RANK[whoKind(a)] ?? 3) - (RANK[whoKind(b)] ?? 3)
    || nameOf(a).localeCompare(nameOf(b))
  ));
}

// One row of the table: an item, its four columns, and what that means.
//
// `items` are whatever the register was asked for, each `{ subjectType,
// subjectId, name, context }`. `entries` are the responsibility rows, of
// every kind, for any of them.
export function buildRegister({ items = [], entries = [], identity = null } = {}) {
  const bySubject = new Map();
  for (const entry of entries) {
    if (!entry || entry.deletedAt) continue;
    const key = `${entry.subjectType}:${entry.subjectId}`;
    if (!bySubject.has(key)) bySubject.set(key, []);
    bySubject.get(key).push(entry);
  }

  const rows = items.map((item) => {
    const mine = bySubject.get(`${item.subjectType}:${item.subjectId}`) ?? [];
    const columns = {};
    for (const kind of KINDS) {
      columns[kind] = sortedEntries(mine.filter((e) => e.kind === kind)).map((entry) => ({
        id: entry.id,
        who: whoKey(entry),
        name: nameOf(entry),
        whoKind: whoKind(entry),
        // Who holds that slot right now, where it has an occupant. Null
        // on a team, a role or a person, where the name is already the
        // answer, and null on a position nobody has filled, which is a
        // gap the screen says out loud rather than printing a blank.
        holder: holderOf(entry),
        note: entry.note ?? null,
        reaches: reaches(entry, identity, item),
      }));
    }

    // Only the two with a rule. Nobody consulted is an answer.
    const gaps = [];
    if (!columns.accountable.length) gaps.push('accountable');
    if (!columns.responsible.length) gaps.push('responsible');

    // How this row reaches the person asking, if it does. Strongest claim
    // wins, because a row that names me and also names my team is mine by
    // name and saying "through your team" would be the weaker truth.
    const hits = KINDS.flatMap((kind) => columns[kind]
      .filter((c) => c.reaches)
      .map((c) => ({ kind, how: c.reaches })));
    const strength = {
      name: 0, role: 1, position: 2, system: 3, team: 4,
    };
    hits.sort((a, b) => strength[a.how] - strength[b.how]);

    return {
      ...item,
      subjectName: subjectName(item.subjectType),
      ...columns,
      gaps,
      // More than one accountable should be impossible: the database
      // refuses it. If it ever happens the row says so rather than
      // quietly drawing the first.
      conflict: columns.accountable.length > 1,
      named: KINDS.some((kind) => columns[kind].length > 0),
      mine: hits.length > 0,
      mineHow: hits[0]?.how ?? null,
      mineKinds: [...new Set(hits.map((h) => h.kind))],
    };
  });

  return rows.sort((a, b) => (
    (SUBJECT_ORDER.get(a.subjectType) ?? 99) - (SUBJECT_ORDER.get(b.subjectType) ?? 99)
    || String(a.context ?? '').localeCompare(String(b.context ?? ''))
    || String(a.name ?? '').localeCompare(String(b.name ?? ''))
  ));
}

// --- reading it ---------------------------------------------------------------

// Narrowing, all of it optional and all of it ANDed. Done here rather than
// in SQL because the register is small enough to hold and because a filter
// that runs in one place cannot disagree with itself.
export function filterRegister(rows = [], {
  mine = false, who = null, subjectType = null, kind = null,
  gapsOnly = false, unnamedOnly = false, q = null,
} = {}) {
  const needle = q ? String(q).trim().toLowerCase() : null;

  return rows.filter((row) => {
    if (mine && !row.mine) return false;
    if (subjectType && row.subjectType !== subjectType) return false;
    if (gapsOnly && !row.gaps.length) return false;
    if (unnamedOnly && row.named) return false;

    if (who) {
      const kinds = kind ? [kind] : KINDS;
      const found = kinds.some((k) => (row[k] ?? []).some((c) => c.who === who));
      if (!found) return false;
    } else if (kind) {
      // A kind on its own asks "where is anybody named at all in this
      // column", which is how somebody finds the things nobody is
      // consulted on.
      if (!(row[kind] ?? []).length) return false;
    }

    if (needle) {
      const hay = [
        row.name, row.context, row.subjectName,
        ...KINDS.flatMap((k) => (row[k] ?? []).map((c) => c.name)),
      ].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }

    return true;
  });
}

// The counts a screen puts above the table. Deliberately not a score: the
// numbers that matter are how much is unowned, and they are reported as
// themselves.
export function registerSummary(rows = []) {
  let named = 0;
  let noAccountable = 0;
  let noResponsible = 0;
  let nobody = 0;
  let mine = 0;

  for (const row of rows) {
    if (row.mine) mine += 1;
    if (!row.named) { nobody += 1; continue; }
    if (!row.accountable.length) noAccountable += 1;
    if (!row.responsible.length) noResponsible += 1;
    if (row.accountable.length && row.responsible.length) named += 1;
  }

  return {
    total: rows.length, named, noAccountable, noResponsible, nobody, mine,
  };
}

// Everyone named anywhere, with what they carry. This is the "whole org can
// see everyone" half: a person who is accountable for eleven things and
// responsible for none is a different person from one the other way round,
// and a list of names alone hides that.
export function whoDirectory(rows = []) {
  const people = new Map();

  for (const row of rows) {
    for (const kind of KINDS) {
      for (const cell of row[kind] ?? []) {
        if (!cell.who) continue;
        if (!people.has(cell.who)) {
          people.set(cell.who, {
            who: cell.who,
            name: cell.name,
            whoKind: cell.whoKind,
            responsible: 0,
            accountable: 0,
            consulted: 0,
            informed: 0,
            total: 0,
          });
        }
        const person = people.get(cell.who);
        person[kind] += 1;
        person.total += 1;
      }
    }
  }

  const RANK = {
    team: 0, role: 1, position: 2, system: 3, person: 4,
  };
  return [...people.values()].sort((a, b) => (
    (RANK[a.whoKind] ?? 3) - (RANK[b.whoKind] ?? 3)
    || b.accountable - a.accountable
    || b.total - a.total
    || a.name.localeCompare(b.name)
  ));
}

// What one party carries, for the page somebody lands on when they click
// their own name. The same rows, read from the other end.
export function forWho(rows = [], who) {
  if (!who) return { who: null, name: null, rows: [], counts: null };
  const matching = [];
  const counts = {
    responsible: 0, accountable: 0, consulted: 0, informed: 0,
  };
  let name = null;

  for (const row of rows) {
    const kinds = KINDS.filter((kind) => (row[kind] ?? []).some((c) => c.who === who));
    if (!kinds.length) continue;
    for (const kind of kinds) {
      counts[kind] += 1;
      name ??= (row[kind] ?? []).find((c) => c.who === who)?.name ?? null;
    }
    matching.push({ ...row, holds: kinds });
  }

  return {
    who, name, rows: matching, counts, total: matching.length,
  };
}
