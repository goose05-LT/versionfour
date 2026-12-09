// Administrators pre-create users. This is where they do it, and it is the
// only place a users row is created from the application.

import express from 'express';

import * as userStore from '../stores/userStore.js';
import * as sessionStore from '../stores/sessionStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import * as clientStore from '../stores/clientStore.js';
import { normalise, problems } from '../domain/entitlement.js';
import * as agentSync from './agentSyncService.js';
import * as accessLevelStore from '../stores/accessLevelStore.js';
import * as guards from '../auth/guards.js';
import { can } from '../auth/guards.js';
import { hashPassword, passwordProblems, generatePassword } from '../auth/password.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+[.][^@\s]+$/;

router.get('/', can('people:view'), async (req, res, next) => {
  try {
    const users = await userStore.list(req.user.tenantId);

    // The roles each person holds, drawn on the same screen as their
    // access level so the two are visibly different things. One says
    // what the account may do here; the other is the job they hold, and
    // is what the RACI names. One read for everybody, not one per row.
    const held = await accountabilityStore.listRoleHolders(req.user.tenantId);
    const byUser = new Map();
    for (const row of held) {
      if (!byUser.has(row.userId)) byUser.set(row.userId, []);
      byUser.get(row.userId).push({ id: row.roleId, name: row.roleName });
    }

    await req.audit({
      action: Actions.USERS_READ,
      outcome: 'ok',
      objectType: 'users',
      detail: { returned: users.length },
    });
    return res.json({
      users: users.map((user) => ({
        ...userStore.publicUser(user),
        roles: byUser.get(user.id) ?? [],
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/', can('people:add'), async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    // Any level the tenant has, not the two that used to be the only
    // ones. An unknown key would make an account that fails closed on
    // every screen, so it is refused here rather than created.
    const wantedLevel = String(req.body?.accessLevel ?? 'member');
    const password = req.body?.password ?? null;

    const problems = [];
    const level = await accessLevelStore.findByKey(req.user.tenantId, wantedLevel);
    if (!level) problems.push('that is not an access level');
    if (!EMAIL_PATTERN.test(email)) problems.push('email is not an address');
    if (name === '') problems.push('name is required');
    if (password !== null) problems.push(...passwordProblems(password).map((p) => `password ${p}`));
    if (problems.length > 0) return res.status(400).json({ error: problems.join('; ') });

    const existing = await userStore.findByEmail(req.user.tenantId, email);
    if (existing) return res.status(409).json({ error: 'That address already has an account' });

    // A break-glass password is optional. Most users sign in with Entra and
    // should have no password at all.
    const passwordHash = password ? await hashPassword(password) : null;
    const user = await userStore.create(req.user.tenantId, {
      email, name, accessLevel: level.key, passwordHash,
    });

    await req.audit({
      action: Actions.USER_CREATED,
      outcome: 'ok',
      objectType: 'user',
      objectId: user.id,
      detail: { email, accessLevel: level.key, withPassword: Boolean(password) },
    });

    return res.status(201).json({ user: userStore.publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

// --- teams from Halo ---------------------------------------------------------
//
// Declared before the /:id routes so a path segment is never mistaken for an
// id.

// What a sync would do, without doing any of it.
router.get('/agent-sync', can('people:view'), async (req, res, next) => {
  try {
    const result = await agentSync.preview(req.user.tenantId);
    await req.audit({
      action: Actions.AGENT_SYNC_PREVIEW,
      outcome: 'ok',
      objectType: 'users',
      detail: {
        agents: result.agentCount, matched: result.matched,
        willSet: result.willSet.length, conflicts: result.conflicts.length,
        unmappedTeams: result.unmappedTeams.length,
      },
    });
    return res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

router.post('/agent-sync', can('people:setup'), async (req, res, next) => {
  try {
    const result = await agentSync.apply(req.user.tenantId, {
      actorUserId: req.user.id, auditor: req,
    });
    return res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

// Several at once. Mapping fourteen teams is one decision made fourteen
// times, and saving them one at a time is fourteen chances to be
// interrupted halfway through.
router.put('/halo-teams/bulk', can('people:setup'), async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body?.mappings) ? req.body.mappings : null;
    if (!rows) return res.status(400).json({ error: 'mappings must be a list' });
    if (rows.length > 200) return res.status(400).json({ error: 'too many at once' });

    // Never trust a computed value from the client: the team ids are
    // checked against the teams that exist rather than taken on trust.
    const teams = await accountabilityStore.listTeams(req.user.tenantId);
    const known = new Set(teams.map((team) => team.id));
    for (const row of rows) {
      if (row.teamId && !known.has(row.teamId)) {
        return res.status(400).json({ error: `${row.haloTeamName}: that is not a team` });
      }
    }

    const result = await accountabilityStore.saveHaloTeamMappings(req.user.tenantId, rows);
    await req.audit({
      action: Actions.HALO_TEAM_MAPPED, outcome: 'ok',
      objectType: 'halo_team_map',
      detail: { change: 'saved together', ...result },
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Optimistic concurrency: the client sends back the version it read.
router.patch('/:id', can('people:edit'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const current = await userStore.findById(tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    // Never trust a computed value from the client: the version comes from
    // the client, everything it guards is read here.
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'version is required' });
    }

    const patch = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim() !== '') {
      patch.name = req.body.name.trim();
    }
    if (typeof req.body?.accessLevel === 'string' && req.body.accessLevel !== '') {
      const level = await accessLevelStore.findByKey(tenantId, req.body.accessLevel);
      if (!level) return res.status(400).json({ error: 'that is not an access level' });
      patch.accessLevel = level.key;
    }
    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      patch.status = req.body.status;
    }

    // A team chosen here is hand written, and hand written beats imported:
    // the Halo sync will report a disagreement rather than overwrite it.
    // The source is decided on the server, never taken from the browser.
    if (Object.prototype.hasOwnProperty.call(req.body ?? {}, 'teamId')) {
      const teamId = req.body.teamId || null;
      if (teamId !== null) {
        const teams = await accountabilityStore.listTeams(tenantId);
        if (!teams.some((team) => team.id === teamId)) {
          return res.status(400).json({ error: 'That is not a team' });
        }
      }
      patch.teamId = teamId;
      patch.teamSource = 'hand';
    }

    // Nobody can lock themselves out of their own tenant. Demoting used
    // to mean one thing, 'member', and now means any level that cannot
    // get back to this screen, so the check asks that question instead
    // of naming a level.
    if (current.id === req.user.id) {
      if (patch.status === 'suspended') {
        return res.status(400).json({ error: 'You cannot suspend your own account' });
      }
      if (patch.accessLevel !== undefined && patch.accessLevel !== current.accessLevel) {
        const moving = await accessLevelStore.findByKey(tenantId, patch.accessLevel);
        if (!guards.holds({ accessLevel: moving.key, permissions: moving.permissions }, 'people:edit')) {
          return res.status(400).json({
            error: 'That level cannot change accounts, so moving yourself to it would lock you out',
          });
        }
      }
    }

    const updated = await userStore.update(tenantId, req.params.id, version, patch);

    // Suspending somebody has to end their sessions now, not at expiry.
    let revoked = 0;
    if (patch.status === 'suspended') {
      revoked = await sessionStore.revokeAllForUser(tenantId, updated.id, 'account suspended');
    }

    await req.audit({
      action: 'teamId' in patch ? Actions.USER_TEAM_CHANGED : Actions.USER_UPDATED,
      outcome: 'ok',
      objectType: 'user',
      objectId: updated.id,
      detail: { ...patch, sessionsRevoked: revoked },
    });

    return res.json({ user: userStore.publicUser(updated) });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
    return next(err);
  }
});

// --- which clients somebody may see -----------------------------------------
//
// Three modes, and the whole difference between them is what happens
// to a client that does not exist yet. 'all' and 'except' pick up
// tomorrow's clients; 'only' does not. See domain/entitlement.js.
//
// No sessions are revoked when this changes. The mode is read from the
// users row on every request and the named clients are read with it,
// so narrowing somebody takes effect on their next click rather than
// at expiry. That is deliberate: an access change that waits for a
// session to end is an access change that has not happened.
router.put('/:id/client-access', can('people:edit'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const current = await userStore.findById(tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'version is required' });
    }

    const asked = {
      mode: req.body?.mode,
      clientIds: Array.isArray(req.body?.clientIds) ? req.body.clientIds : [],
    };
    const found = problems(asked);
    if (found.length > 0) return res.status(400).json({ error: found[0] });

    // What will actually be stored, which on 'all' is nothing. Checking
    // the list the browser sent rather than the list that gets written
    // meant an administrator who had excluded a client from themselves
    // could no longer name it, and so could not put their own setting
    // back to 'all' while the browser was still sending the tick.
    // Caught driving it, 03/12/2026.
    const patch = normalise(asked);

    // Never trust a computed value from the client: every id named is
    // checked against the clients that exist.
    const real = await clientStore.existingIds(tenantId, patch.clientIds);
    for (const id of patch.clientIds) {
      if (!real.has(id)) return res.status(400).json({ error: 'that is not a client' });
      // And against what this administrator can see themselves. Nobody
      // hands on access they do not have, and an administrator who was
      // narrowed to six clients must not be able to name the seventh,
      // in either direction: naming it to grant it, or naming it to
      // find out that it is there.
      //
      // Which means a narrowed administrator cannot widen themselves by
      // naming a client they cannot see. The way out is 'all', which
      // names nothing, or another administrator who is not narrowed.
      // Said out loud because the first instinct on meeting this is
      // that it is a bug.
      if (!req.canSeeClient(id)) return res.status(400).json({ error: 'that is not a client' });
    }

    const updated = await userStore.setAccess(tenantId, req.params.id, version, patch);

    await req.audit({
      action: Actions.USER_ACCESS_CHANGED,
      outcome: 'ok',
      objectType: 'user',
      objectId: updated.id,
      // The ids as well as the count. This is the row somebody reads
      // when they ask who could have seen a client in March, and a
      // count cannot answer that.
      detail: {
        mode: patch.mode,
        named: patch.clientIds.length,
        clientIds: patch.clientIds,
        was: current.clientAccess ?? 'all',
      },
    });

    return res.json({ user: userStore.publicUser(updated) });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
    return next(err);
  }
});

// Issues a break-glass password and returns it once. The TOTP secret is
// cleared with it, so the next password sign in enrols an authenticator.
router.post('/:id/break-glass', can('people:edit'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const current = await userStore.findById(tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    const password = generatePassword();
    await userStore.update(tenantId, current.id, current.version, {
      passwordHash: await hashPassword(password),
      totpSecret: null,
      totpConfirmedAt: null,
    });

    await req.audit({
      action: Actions.USER_UPDATED,
      outcome: 'ok',
      objectType: 'user',
      objectId: current.id,
      detail: { breakGlassPasswordIssued: true, totpReset: true },
    });

    // Shown once and never stored in a readable form.
    return res.json({ password });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    return next(err);
  }
});

// Nothing is hard deleted.
router.delete('/:id', can('people:delete'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own account' });
    }
    const current = await userStore.findById(tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    await userStore.softDelete(tenantId, current.id, current.version);
    const revoked = await sessionStore.revokeAllForUser(tenantId, current.id, 'account deleted');

    await req.audit({
      action: Actions.USER_DELETED,
      outcome: 'ok',
      objectType: 'user',
      objectId: current.id,
      detail: { email: current.email, sessionsRevoked: revoked },
    });

    return res.json({ ok: true });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    return next(err);
  }
});

export default router;
