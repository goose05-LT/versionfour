// Administrators pre-create users. This is where they do it, and it is the
// only place a users row is created from the application.

import express from 'express';

import * as userStore from '../stores/userStore.js';
import * as sessionStore from '../stores/sessionStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import * as agentSync from './agentSyncService.js';
import { requireAdmin } from '../auth/guards.js';
import { hashPassword, passwordProblems, generatePassword } from '../auth/password.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+[.][^@\s]+$/;

router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const users = await userStore.list(req.user.tenantId);
    await req.audit({
      action: Actions.USERS_READ,
      outcome: 'ok',
      objectType: 'users',
      detail: { returned: users.length },
    });
    return res.json({ users: users.map(userStore.publicUser) });
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    const password = req.body?.password ?? null;

    const problems = [];
    if (!EMAIL_PATTERN.test(email)) problems.push('email is not an address');
    if (name === '') problems.push('name is required');
    if (password !== null) problems.push(...passwordProblems(password).map((p) => `password ${p}`));
    if (problems.length > 0) return res.status(400).json({ error: problems.join('; ') });

    const existing = await userStore.findByEmail(req.user.tenantId, email);
    if (existing) return res.status(409).json({ error: 'That address already has an account' });

    // A break-glass password is optional. Most users sign in with Entra and
    // should have no password at all.
    const passwordHash = password ? await hashPassword(password) : null;
    const user = await userStore.create(req.user.tenantId, { email, name, role, passwordHash });

    await req.audit({
      action: Actions.USER_CREATED,
      outcome: 'ok',
      objectType: 'user',
      objectId: user.id,
      detail: { email, role, withPassword: Boolean(password) },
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
router.get('/agent-sync', requireAdmin, async (req, res, next) => {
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

router.post('/agent-sync', requireAdmin, async (req, res, next) => {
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

// One Halo team name to one of ours, or deliberately to nothing.
router.put('/halo-teams', requireAdmin, async (req, res, next) => {
  try {
    const haloTeamName = String(req.body?.haloTeamName ?? '').trim();
    if (!haloTeamName) return res.status(400).json({ error: 'haloTeamName is required' });

    const teamId = req.body?.teamId || null;
    if (teamId !== null) {
      const teams = await accountabilityStore.listTeams(req.user.tenantId);
      if (!teams.some((team) => team.id === teamId)) {
        return res.status(400).json({ error: 'That is not a team' });
      }
    }

    const mapping = await accountabilityStore.saveHaloTeamMapping(req.user.tenantId, {
      haloTeamName,
      teamId,
      ignored: req.body?.ignored === true,
      note: String(req.body?.note ?? '').trim() || null,
    });
    await req.audit({
      action: Actions.HALO_TEAM_MAPPED,
      outcome: 'ok',
      objectType: 'halo_team_map',
      objectId: mapping.id,
      detail: { haloTeamName, teamId },
    });
    return res.json({ mapping });
  } catch (err) {
    return next(err);
  }
});

// Several at once. Mapping fourteen teams is one decision made fourteen
// times, and saving them one at a time is fourteen chances to be
// interrupted halfway through.
router.put('/halo-teams/bulk', requireAdmin, async (req, res, next) => {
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

// Removing a mapping is not the same as mapping to nothing. It puts that
// Halo team back to nobody having decided.
router.delete('/halo-teams/:id', requireAdmin, async (req, res, next) => {
  try {
    await accountabilityStore.deleteHaloTeamMapping(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.HALO_TEAM_MAPPED,
      outcome: 'ok',
      objectType: 'halo_team_map',
      objectId: req.params.id,
      detail: { removed: true },
    });
    return res.json({ ok: true });
  } catch (err) {
    if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
    return next(err);
  }
});

// Optimistic concurrency: the client sends back the version it read.
router.patch('/:id', requireAdmin, async (req, res, next) => {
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
    if (req.body?.role === 'admin' || req.body?.role === 'member') {
      patch.role = req.body.role;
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

    // An administrator cannot lock themselves out of their own tenant by
    // suspending or demoting the account they are using.
    if (current.id === req.user.id && (patch.status === 'suspended' || patch.role === 'member')) {
      return res.status(400).json({ error: 'You cannot suspend or demote your own account' });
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

// Issues a break-glass password and returns it once. The TOTP secret is
// cleared with it, so the next password sign in enrols an authenticator.
router.post('/:id/break-glass', requireAdmin, async (req, res, next) => {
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
router.delete('/:id', requireAdmin, async (req, res, next) => {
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
