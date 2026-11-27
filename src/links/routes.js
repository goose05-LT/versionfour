// Where the how-to lives, for anything that has one.
// Thin routes. The rules live in domain/links.js.

import express from 'express';

import * as linkStore from '../stores/linkStore.js';
import { validateLink, SUBJECTS, KINDS } from '../domain/links.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

const SUBJECT_SET = new Set(SUBJECTS);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  return next(err);
}

// What a link can be, so the picker is drawn from the rules rather than a
// second list in the browser that has to be kept in step.
router.get('/kinds', async (req, res) => res.json({ kinds: KINDS, subjects: SUBJECTS }));

// Every link of one kind of subject, in one call.
//
// A checklist run has ten steps and each one may have a how-to behind
// it. Ten calls to draw one screen is how a screen gets slow and then
// gets cached wrongly, and the store has answered this in one query
// since it was written.
//
// Before /:subjectType/:subjectId, which is two segments, so there is
// no clash. Declared here because the next person will add a one
// segment route and wonder.
router.get('/:subjectType', async (req, res, next) => {
  try {
    const { subjectType } = req.params;
    if (!SUBJECT_SET.has(subjectType)) {
      return res.status(400).json({ error: 'not a thing that can carry a link' });
    }
    return res.json({ links: await linkStore.listForType(req.user.tenantId, subjectType) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:subjectType/:subjectId', async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    if (!SUBJECT_SET.has(subjectType)) {
      return res.status(400).json({ error: 'not a thing that can carry a link' });
    }
    return res.json({ links: await linkStore.listFor(req.user.tenantId, subjectType, subjectId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:subjectType/:subjectId', requireAdmin, async (req, res, next) => {
  try {
    const { subjectType, subjectId } = req.params;
    // Never trust a computed value from the client: the shape that gets
    // stored is built here from the rules, not taken from the request.
    const checked = validateLink(subjectType, req.body ?? {});
    if (!checked.ok) return res.status(400).json({ error: checked.error });

    const link = await linkStore.add(
      req.user.tenantId,
      { ...checked.link, subjectId },
      { createdBy: req.user.id },
    );
    await req.audit({
      action: Actions.LINK_CHANGED, outcome: 'ok',
      objectType: subjectType, objectId: subjectId,
      detail: { change: 'added', kind: link.kind, label: link.label },
    });
    return res.status(201).json({ link });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    await linkStore.remove(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.LINK_CHANGED, outcome: 'ok', detail: { change: 'removed' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
