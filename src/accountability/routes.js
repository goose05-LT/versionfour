// Teams, systems, and who is accountable or responsible for anything.
// Thin routes. The rules live in domain/accountability.js.

import express from 'express';

import * as store from '../stores/accountabilityStore.js';
import * as userStore from '../stores/userStore.js';
import {
  resolve, accountableChange, resolveSystems, isRelation,
  SUBJECTS, KINDS, RELATIONS,
} from '../domain/accountability.js';
import { registerSummary, whoDirectory } from '../domain/raci.js';
import * as registerService from './registerService.js';
import { SYSTEM_TYPES, isSystemType } from '../domain/systemTypes.js';
import { requireAuth, can } from '../auth/guards.js';
import { refuse } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

function bad(res, message) {
  return res.status(400).json({ error: message });
}

const SUBJECT_SET = new Set(SUBJECTS);

// Of the things somebody can be accountable for, one belongs to a
// client. The rest are tenant wide, so who owns a standard is
// everybody's answer and is not narrowed.
//
// Returns true when it has answered, like refuse itself.
async function refuseForSubject(req, res, subjectType, subjectId) {
  if (subjectType !== 'client') return false;
  return refuse(req, res, subjectId, { objectType: 'client', objectId: subjectId });
}
const KIND_SET = new Set(KINDS);

// One pick from the screen, checked. Five ways to name somebody and
// exactly one of them per row: a row that names a team and a role is two
// answers to a question that has one.
//
// Returns { party } or { error }, so the caller can refuse the whole
// request rather than writing three of four picks and reporting the
// fourth as a failure.
function readParty(raw = {}) {
  const party = {
    teamId: raw.teamId || null,
    roleId: raw.roleId || null,
    userId: raw.userId || null,
    relation: raw.relation || null,
    systemOwnerId: raw.systemOwnerId || null,
  };
  const named = Object.values(party).filter(Boolean).length;
  if (named === 0) return { error: 'name a team, a role, a person, a position or a system owner' };
  if (named > 1) return { error: 'name one party at a time, not several in one row' };
  if (party.relation && !isRelation(party.relation)) {
    return { error: `${party.relation} is not a position this knows about` };
  }
  return { party };
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// --- roles ------------------------------------------------------------------
//
// A role is a job somebody holds. A team is a group they belong to. Both can
// be accountable and they answer different questions, which is why there
// are two lists rather than one list of fifteen things with two meanings.

router.get('/roles', can('responsibilities:view'), async (req, res, next) => {
  try {
    const [roles, holders] = await Promise.all([
      store.listRoles(req.user.tenantId),
      store.listRoleHolders(req.user.tenantId),
    ]);
    return res.json({
      roles: roles.map((role) => ({
        ...role,
        holders: holders
          .filter((h) => String(h.roleId) === String(role.id))
          .map((h) => ({ id: h.id, userId: h.userId, name: h.userName, note: h.note })),
      })),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/roles', can('responsibilities:setup'), async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const role = await store.createRole(req.user.tenantId, {
      ...req.body, key: slug(req.body.key ?? req.body.name),
    });
    await req.audit({
      action: Actions.ROLE_CHANGED, outcome: 'ok',
      objectType: 'role', objectId: role.id, detail: { change: 'created', name: role.name },
    });
    return res.status(201).json({ role });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/roles/:id', can('responsibilities:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const role = await store.updateRole(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.ROLE_CHANGED, outcome: 'ok',
      objectType: 'role', objectId: role.id, detail: { change: 'renamed', name: role.name },
    });
    return res.json({ role });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/roles/:id', can('responsibilities:setup'), async (req, res, next) => {
  try {
    await store.deleteRole(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.ROLE_CHANGED, outcome: 'ok',
      objectType: 'role', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Who holds it. A role can be held by more than one person: two account
// managers is not a conflict.
router.post('/roles/:id/holders', can('responsibilities:setup'), async (req, res, next) => {
  try {
    if (!req.body?.userId) return bad(res, 'userId is required');
    const holder = await store.giveRole(req.user.tenantId, {
      roleId: req.params.id,
      userId: req.body.userId,
      note: req.body.note ?? null,
      createdBy: req.user.id,
    });
    await req.audit({
      action: Actions.ROLE_CHANGED, outcome: 'ok',
      objectType: 'role', objectId: req.params.id,
      detail: { change: 'given', userId: req.body.userId },
    });
    return res.status(201).json({ holder });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/holders/:id', can('responsibilities:setup'), async (req, res, next) => {
  try {
    await store.takeRole(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.ROLE_CHANGED, outcome: 'ok', detail: { change: 'taken back' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- teams ------------------------------------------------------------------

router.get('/teams', can('responsibilities:view'), async (req, res, next) => {
  try {
    return res.json({ teams: await store.listTeams(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/teams', can('responsibilities:setup'), async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const key = String(req.body.key ?? req.body.name).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const team = await store.createTeam(req.user.tenantId, { ...req.body, key });
    await req.audit({
      action: Actions.TEAM_CHANGED, outcome: 'ok',
      objectType: 'team', objectId: team.id, detail: { change: 'created', name: team.name },
    });
    return res.status(201).json({ team });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/teams/:id', can('responsibilities:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const team = await store.updateTeam(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.TEAM_CHANGED, outcome: 'ok',
      objectType: 'team', objectId: team.id, detail: { change: 'updated' },
    });
    return res.json({ team });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/teams/:id', can('responsibilities:setup'), async (req, res, next) => {
  try {
    await store.deleteTeam(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.TEAM_CHANGED, outcome: 'ok',
      objectType: 'team', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- systems ----------------------------------------------------------------

// The type is a fixed vocabulary and the database says so too. This is
// the half that gives a person a sentence rather than a constraint name.
//
// Null and an empty box both mean nobody has said, which is allowed.
// None of the fourteen systems that existed when this shipped had been
// classified, and refusing to save one until somebody picks a type would
// have made every other edit on the screen wait on that decision.
function checkSystem(body = {}) {
  const category = body.category ?? null;
  if (category === null || category === '') return null;
  if (!isSystemType(category)) {
    return `${category} is not a kind of system this knows about.`;
  }
  return null;
}

// The list, and the two vocabularies a screen needs to draw its filters
// without a second round trip. Teams come down with it because area is a
// team, and a menu that has to fetch its own options is a menu that is
// empty for the first half second it is on the screen.
router.get('/systems', can('responsibilities:view'), async (req, res, next) => {
  try {
    const [systems, teams, users] = await Promise.all([
      store.listSystems(req.user.tenantId),
      store.listTeams(req.user.tenantId),
      // The owner is a person, so the menu needs the people. Same round
      // trip as the other two, for the same reason: a menu that fetches
      // its own options is empty for the first half second it is open.
      userStore.list(req.user.tenantId),
    ]);
    return res.json({
      systems,
      types: SYSTEM_TYPES,
      teams: teams.map((t) => ({ id: t.id, name: t.name })),
      users: users.map((u) => ({ id: u.id, name: u.name })),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// What a system is named on, for the half of that count Knowledge cannot
// show: a document written about one client lives on that client's page,
// and there is no screen listing those across every client.
router.get('/systems/:id/documents', can('responsibilities:view'), async (req, res, next) => {
  try {
    return res.json({
      documents: await store.systemDocuments(req.user.tenantId, req.params.id),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/systems', can('responsibilities:setup'), async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const wrong = checkSystem(req.body);
    if (wrong) return bad(res, wrong);
    const key = String(req.body.key ?? req.body.name).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const system = await store.createSystem(req.user.tenantId, { ...req.body, key });
    await req.audit({
      action: Actions.SYSTEM_CHANGED, outcome: 'ok',
      objectType: 'system', objectId: system.id, detail: { change: 'created', name: system.name },
    });
    return res.status(201).json({ system });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/systems/:id', can('responsibilities:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const wrong = checkSystem(req.body);
    if (wrong) return bad(res, wrong);
    const system = await store.updateSystem(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.SYSTEM_CHANGED, outcome: 'ok',
      objectType: 'system', objectId: system.id, detail: { change: 'updated' },
    });
    return res.json({ system });
  } catch (err) {
    return handle(err, res, next);
  }
});

// What is pointing at this system, named rather than counted, so somebody
// can go and move those before deleting it.
router.get('/systems/:id/usage', can('responsibilities:view'), async (req, res, next) => {
  try {
    return res.json({ usage: await store.systemUsage(req.user.tenantId, req.params.id) });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Only when nothing points at it. Anything else is a retirement: a system
// that was the evidence for a standard is part of why that standard says
// what it says.
router.delete('/systems/:id', can('responsibilities:setup'), async (req, res, next) => {
  try {
    const result = await store.deleteSystem(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.SYSTEM_CHANGED, outcome: 'ok',
      objectType: 'system', objectId: req.params.id,
      detail: { change: 'deleted', name: result.name },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the register: everything, and who is on it -----------------------------
//
// Before the two segment route below, or /register/mine would be read as a
// subject type called "register".
//
// Everybody can read it, and that is the point. A RACI that only its
// author can see has not been published, and the question it exists to
// answer, "who do I go to", is asked by the people who are not on it.
// Writing is still admin, through the routes already here.
router.get('/register', can('responsibilities:view'), async (req, res, next) => {
  try {
    // Clients are off by default: four hundred account names would bury
    // the forty things the firm runs. Asked for explicitly they come in,
    // entitlement unchanged, because the client rows are filtered to what
    // this person may see before they leave.
    const includeClients = req.query.clients === 'true';
    const built = await registerService.register(req.user.tenantId, req.user, { includeClients });

    const rows = includeClients
      ? built.rows.filter((row) => row.subjectType !== 'client' || req.canSeeClient(row.subjectId))
      : built.rows;

    await req.audit({
      action: Actions.REGISTER_READ, outcome: 'ok',
      detail: { rows: rows.length, clients: includeClients },
    });

    // The counts and the directory are recomputed from what this person
    // may actually see, or somebody narrowed to two clients would read a
    // total that includes the other four hundred.
    return res.json({
      ...built,
      rows,
      summary: registerSummary(rows),
      who: whoDirectory(rows),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- who is accountable and responsible, for anything -----------------------

router.get('/:subjectType/:subjectId', can('responsibilities:view'), async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing anybody can be accountable for');

    if (await refuseForSubject(req, res, subjectType, subjectId)) return undefined;

    const [entries, systemLinks, systems] = await Promise.all([
      store.listFor(req.user.tenantId, subjectType, subjectId),
      store.systemsFor(req.user.tenantId, subjectType, subjectId),
      store.listSystems(req.user.tenantId),
    ]);

    return res.json({
      ...resolve(entries),
      entries,
      systems: resolveSystems(systemLinks, systems),
      // What the positions mean, and whether this subject can resolve
      // them. A position only has an occupant on a client; everywhere
      // else it is a standing answer and the editor says so rather than
      // drawing a name that is not there.
      relations: RELATIONS,
      resolvesPositions: subjectType === 'client',
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Several parties at once, because the screen now asks once and saves
// once. Glyn, 09/12/2026: "I need ability to select multiple teams, roles
// etc as it could be leader of a team."
//
// The data never needed a change for this: a responsibility has always
// been one row per party. What needed changing is that one request now
// carries several, and that it is all or nothing. Four picks that write
// three rows and report the fourth would leave the screen showing a thing
// nobody chose, so every pick is checked before any of them is written.
//
// Accountable is the exception, and it is RACI's own rule rather than a
// limit of this route: there is exactly one, so naming two is refused
// with the reason rather than quietly keeping the last.
router.post('/:subjectType/:subjectId', can('responsibilities:add'), async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    const { kind } = req.body ?? {};
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing anybody can be accountable for');
    if (!KIND_SET.has(kind)) return bad(res, 'kind must be responsible, accountable, consulted or informed');
    if (await refuseForSubject(req, res, subjectType, subjectId)) return undefined;

    // One party in the body is the old shape and still works, because the
    // per subject editor and the register both post it.
    const asked = Array.isArray(req.body?.parties) && req.body.parties.length
      ? req.body.parties
      : [req.body ?? {}];

    const parties = [];
    for (const raw of asked) {
      const { party, error } = readParty(raw);
      if (error) return bad(res, error);
      parties.push({ ...party, note: (raw.note ?? req.body?.note ?? null) || null });
    }

    if (kind === 'accountable' && parties.length > 1) {
      return bad(res, 'Only one party can be accountable. If two are, nobody is.');
    }

    // What this will displace, worked out before it happens. The names are
    // looked up rather than taken from the request, so the sentence says who
    // rather than "nobody becomes accountable".
    const before = await store.listFor(req.user.tenantId, subjectType, subjectId);
    let change = null;
    if (kind === 'accountable') {
      const only = parties[0];
      const [teams, roles, systems] = await Promise.all([
        only.teamId ? store.listTeams(req.user.tenantId) : [],
        only.roleId ? store.listRoles(req.user.tenantId) : [],
        only.systemOwnerId ? store.listSystems(req.user.tenantId) : [],
      ]);
      change = accountableChange(before, {
        ...only,
        teamName: teams.find((t) => String(t.id) === String(only.teamId))?.name ?? null,
        roleName: roles.find((r) => String(r.id) === String(only.roleId))?.name ?? null,
        userName: only.userId === req.user.id ? req.user.name : null,
        systemName: systems.find((s) => String(s.id) === String(only.systemOwnerId))?.name ?? null,
      });
    }

    const written = [];
    for (const party of parties) {
      written.push(await store.set(req.user.tenantId, {
        subjectType, subjectId, kind, ...party, createdBy: req.user.id,
      }));
    }

    await req.audit({
      action: Actions.RESPONSIBILITY_CHANGED, outcome: 'ok',
      objectType: subjectType, objectId: subjectId,
      detail: {
        kind,
        parties: parties.map((p) => ({
          teamId: p.teamId, roleId: p.roleId, userId: p.userId,
          relation: p.relation, systemOwnerId: p.systemOwnerId,
        })),
        replaced: written.some((w) => Boolean(w.replaced)),
      },
    });

    // The single result stays on the response as it was, so nothing that
    // reads `entry` has to learn a new shape to keep working.
    return res.status(201).json({ ...written[0], written: written.length, change });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/entries/:id', can('responsibilities:delete'), async (req, res, next) => {
  try {
    await store.remove(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.RESPONSIBILITY_CHANGED, outcome: 'ok',
      detail: { change: 'removed' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- which systems the work happens in --------------------------------------

// Several systems at once. Glyn, 09/12/2026: "we might have multiple
// systems added to say patch management which could be Intune and Ninja."
//
// The table always allowed it, and the screen asked one at a time, which
// made naming two a thing somebody did once and then stopped bothering
// with. One purpose across the lot, because the purpose is what the work
// uses them for and splitting it per system is a different question that
// nobody has asked for.
router.post('/:subjectType/:subjectId/systems', can('responsibilities:add'), async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing a system can be named on');
    if (await refuseForSubject(req, res, subjectType, subjectId)) return undefined;

    const systemIds = Array.isArray(req.body?.systemIds) && req.body.systemIds.length
      ? req.body.systemIds.filter(Boolean)
      : [req.body?.systemId].filter(Boolean);
    if (!systemIds.length) return bad(res, 'name at least one system');

    const links = [];
    for (const systemId of systemIds) {
      links.push(await store.linkSystem(req.user.tenantId, {
        subjectType, subjectId, systemId,
        purpose: req.body.purpose ?? null, createdBy: req.user.id,
      }));
    }
    await req.audit({
      action: Actions.SYSTEM_LINKED, outcome: 'ok',
      objectType: subjectType, objectId: subjectId,
      detail: { systemIds },
    });
    return res.status(201).json({ link: links[0], links });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/system-links/:id', can('responsibilities:delete'), async (req, res, next) => {
  try {
    await store.unlinkSystem(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
