// Teams, systems, and who is accountable or responsible for anything.
// Thin routes. The rules live in domain/accountability.js.

import express from 'express';

import * as store from '../stores/accountabilityStore.js';
import { resolve, accountableChange, resolveSystems, SUBJECTS, KINDS } from '../domain/accountability.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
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
const KIND_SET = new Set(KINDS);

// --- teams ------------------------------------------------------------------

router.get('/teams', async (req, res, next) => {
  try {
    return res.json({ teams: await store.listTeams(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/teams', requireAdmin, async (req, res, next) => {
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

router.patch('/teams/:id', requireAdmin, async (req, res, next) => {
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

router.delete('/teams/:id', requireAdmin, async (req, res, next) => {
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

router.get('/systems', async (req, res, next) => {
  try {
    return res.json({ systems: await store.listSystems(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/systems', requireAdmin, async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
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

router.patch('/systems/:id', requireAdmin, async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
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

// --- who is accountable and responsible, for anything -----------------------

router.get('/:subjectType/:subjectId', async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing anybody can be accountable for');

    const [entries, systemLinks, systems] = await Promise.all([
      store.listFor(req.user.tenantId, subjectType, subjectId),
      store.systemsFor(req.user.tenantId, subjectType, subjectId),
      store.listSystems(req.user.tenantId),
    ]);

    return res.json({
      ...resolve(entries),
      entries,
      systems: resolveSystems(systemLinks, systems),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:subjectType/:subjectId', async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    const { kind, teamId, userId } = req.body ?? {};
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing anybody can be accountable for');
    if (!KIND_SET.has(kind)) return bad(res, 'kind must be accountable or responsible');
    if (!teamId && !userId) return bad(res, 'name a team or a person');

    // What this will displace, worked out before it happens. The names are
    // looked up rather than taken from the request, so the sentence says who
    // rather than "nobody becomes accountable".
    const before = await store.listFor(req.user.tenantId, subjectType, subjectId);
    let change = null;
    if (kind === 'accountable') {
      const teams = teamId ? await store.listTeams(req.user.tenantId) : [];
      const team = teams.find((t) => String(t.id) === String(teamId));
      change = accountableChange(before, {
        teamId,
        userId,
        teamName: team?.name ?? null,
        userName: userId === req.user.id ? req.user.name : null,
      });
    }

    const result = await store.set(req.user.tenantId, {
      subjectType, subjectId, kind, teamId, userId,
      note: req.body.note ?? null, createdBy: req.user.id,
    });

    await req.audit({
      action: Actions.RESPONSIBILITY_CHANGED, outcome: 'ok',
      objectType: subjectType, objectId: subjectId,
      detail: { kind, teamId: teamId ?? null, userId: userId ?? null, replaced: Boolean(result.replaced) },
    });

    return res.status(201).json({ ...result, change });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/entries/:id', async (req, res, next) => {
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

router.post('/:subjectType/:subjectId/systems', async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    if (!SUBJECT_SET.has(subjectType)) return bad(res, 'not a thing a system can be named on');
    if (!req.body?.systemId) return bad(res, 'systemId is required');

    const link = await store.linkSystem(req.user.tenantId, {
      subjectType, subjectId, systemId: req.body.systemId,
      purpose: req.body.purpose ?? null, createdBy: req.user.id,
    });
    await req.audit({
      action: Actions.SYSTEM_LINKED, outcome: 'ok',
      objectType: subjectType, objectId: subjectId,
      detail: { systemId: req.body.systemId },
    });
    return res.status(201).json({ link });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/system-links/:id', async (req, res, next) => {
  try {
    await store.unlinkSystem(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
