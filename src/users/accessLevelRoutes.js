// Access levels: the screen where somebody decides what an account may do.
//
// Glyn, 09/12/2026: "I think we will have other roles that determine
// permissions around what they can add, edit or view or delete in this
// platform."
//
// Reading the levels is people:view, because the People screen draws
// them beside each account. Changing one is people:setup, which is a
// different decision from changing a person: giving somebody the delete
// button and hiring them are not the same afternoon's work.

import express from 'express';

import * as accessLevelStore from '../stores/accessLevelStore.js';
import * as permissions from '../domain/permissions.js';
import { requireAuth, can } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

const KEY_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  return next(err);
}

// The levels, and the catalogue they are built from. One call, because a
// screen that drew the ticks from one response and their names from
// another would be a screen that can show a tick with no name on it.
router.get('/', can('people:view'), async (req, res, next) => {
  try {
    const [levels, counts] = await Promise.all([
      accessLevelStore.list(req.user.tenantId),
      accessLevelStore.counts(req.user.tenantId),
    ]);
    return res.json({
      levels: levels.map((level) => ({
        ...level,
        held: counts[level.key] ?? 0,
        summary: permissions.summarise(level),
      })),
      catalogue: {
        areas: permissions.AREAS,
        verbs: permissions.VERBS,
        verbWords: permissions.VERB_WORDS,
      },
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/', can('people:setup'), async (req, res, next) => {
  try {
    const key = String(req.body?.key ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const problems = [];
    // The key is matched against an Entra enterprise app role's value,
    // so it is an interface and is held to a shape rather than taken as
    // typed.
    if (!KEY_PATTERN.test(key)) {
      problems.push('the key must be lower case letters, numbers, dashes or underscores');
    }
    if (name === '') problems.push('a name is required');
    if (await accessLevelStore.findByKey(req.user.tenantId, key)) {
      problems.push('that key is already a level');
    }
    const wanted = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
    const unknown = permissions.unknown(wanted);
    if (unknown.length) problems.push(`not a permission: ${unknown.join(', ')}`);
    const nonsense = permissions.problems(wanted);
    if (nonsense.length) problems.push(...nonsense);
    if (problems.length) return res.status(400).json({ error: problems.join('; ') });

    const level = await accessLevelStore.create(req.user.tenantId, {
      key,
      name,
      description: req.body?.description ? String(req.body.description).trim() : null,
      permissions: wanted,
    });
    await req.audit({
      action: Actions.ACCESS_LEVEL_CHANGED,
      outcome: 'ok',
      objectType: 'access_level',
      objectId: level.id,
      // The permissions themselves, not a count. A year from now the
      // question will be what this level could do in March, and a
      // number does not answer it.
      detail: { created: true, key: level.key, permissions: level.permissions },
    });
    return res.status(201).json({ level });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('people:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'version is required' });
    }
    const current = await accessLevelStore.findById(req.user.tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    const patch = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim() !== '') {
      patch.name = req.body.name.trim();
    }
    if (req.body?.description !== undefined) {
      patch.description = req.body.description ? String(req.body.description).trim() : null;
    }
    if (req.body?.permissions !== undefined) {
      const wanted = Array.isArray(req.body.permissions) ? req.body.permissions : [];
      const unknown = permissions.unknown(wanted);
      if (unknown.length) {
        return res.status(400).json({ error: `not a permission: ${unknown.join(', ')}` });
      }
      const nonsense = permissions.problems(wanted);
      if (nonsense.length) return res.status(400).json({ error: nonsense.join('; ') });
      patch.permissions = wanted;
    }

    // Nobody narrows the level they are standing on. Not a theoretical
    // worry: the way this goes wrong is somebody tidying up their own
    // level at five on a Friday and locking the tenant out of its own
    // administration until Monday.
    if (patch.permissions && current.key === req.user.accessLevel) {
      return res.status(400).json({
        error: 'That is your own access level. Change it from another account, '
          + 'so a mistake cannot lock you out.',
      });
    }

    const level = await accessLevelStore.update(
      req.user.tenantId, req.params.id, version, patch,
    );
    await req.audit({
      action: Actions.ACCESS_LEVEL_CHANGED,
      outcome: 'ok',
      objectType: 'access_level',
      objectId: level.id,
      detail: {
        key: level.key,
        // Both sides, so the trail says what changed and not only what
        // it ended up as.
        was: current.permissions,
        now: level.permissions,
      },
    });
    return res.json({ level });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', can('people:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.query?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'version is required' });
    }
    const current = await accessLevelStore.findById(req.user.tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });

    await accessLevelStore.remove(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.ACCESS_LEVEL_CHANGED,
      outcome: 'ok',
      objectType: 'access_level',
      objectId: req.params.id,
      detail: { removed: true, key: current.key, permissions: current.permissions },
    });
    return res.json({ removed: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
