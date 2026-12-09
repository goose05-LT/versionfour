// Assessments, client exceptions and initiatives.

import express from 'express';

import * as standardStore from '../stores/standardStore.js';
import * as standardService from './standardService.js';
import { requireAuth, can } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';
import { visibleRows } from '../domain/entitlement.js';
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

const RATINGS = new Set(['satisfactory', 'needs_attention', 'at_risk', 'not_applicable']);

// An assessment, an item and an initiative each belong to a client and
// none of them says so in the url. Each is looked up before anything is
// read or changed, because entitlement is checked against the client
// and something has to say which client that is.
//
// Each returns true when it has answered, like refuse itself. A row
// that does not exist is left to the handler, so a missing one and a
// refused one keep answering the same way they already did.
async function refuseForAssessment(req, res, id) {
  const assessment = await standardStore.findAssessment(req.user.tenantId, id);
  if (!assessment) return false;
  return refuse(req, res, assessment.clientId, { objectType: 'assessment', objectId: id });
}

async function refuseForItem(req, res, itemId) {
  const item = await standardStore.findItem(req.user.tenantId, itemId);
  if (!item) return false;
  return refuse(req, res, item.clientId, { objectType: 'assessment_item', objectId: itemId });
}

// --- how one client stands --------------------------------------------------

// The standards this client is held to, and what they do differently.
router.get('/clients/:clientId/standards', can('assessments:view'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const result = await standardService.standardsForClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.STANDARDS_READ, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: result.counts,
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// The flag. What this client is short on, and what they are excused from.
router.get('/clients/:clientId/alignment', can('assessments:view'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const result = await standardService.alignmentForClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.ASSESSMENT_READ, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { assessed: result.assessed, gaps: result.gaps.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// An exception. Never accepted without a reason.
router.put('/clients/:clientId/standards/:standardId', can('assessments:edit'), async (req, res, next) => {
  try {
    const { action, reason } = req.body ?? {};
    if (action !== 'exclude' && action !== 'override') {
      return bad(res, 'action must be exclude or override');
    }
    if (!reason || !String(reason).trim()) {
      return bad(res, 'an exception needs a reason');
    }

    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;

    const exception = await standardStore.setClientStandard(req.user.tenantId, {
      ...req.body,
      clientId: req.params.clientId,
      standardId: req.params.standardId,
      decidedBy: req.user.id,
    });

    await req.audit({
      action: Actions.STANDARD_EXCEPTION_DECIDED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { standardId: req.params.standardId, exceptionAction: action },
    });
    return res.json({ exception });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/clients/:clientId/standards/:standardId', can('assessments:delete'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    await standardStore.clearClientStandard(
      req.user.tenantId, req.params.clientId, req.params.standardId,
    );
    await req.audit({
      action: Actions.STANDARD_EXCEPTION_DECIDED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { standardId: req.params.standardId, exceptionAction: 'cleared' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- assessments ------------------------------------------------------------

router.get('/', can('assessments:view'), async (req, res, next) => {
  try {
    // Every assessment belongs to a client, so the list is narrowed
    // the same way the client list is.
    const assessments = visibleRows(accessOf(req),
      await standardStore.listAssessments(req.user.tenantId, {
        clientId: req.query.clientId ?? null,
      }));
    await req.audit({
      action: Actions.ASSESSMENT_READ, outcome: 'ok',
      detail: { count: assessments.length },
    });
    return res.json({ assessments });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/', can('assessments:add'), async (req, res, next) => {
  try {
    const { clientId, title } = req.body ?? {};
    if (!clientId || !title) return bad(res, 'clientId and title are required');
    if (await refuse(req, res, clientId, { objectType: 'client' })) return undefined;

    const result = await standardService.startAssessment(req.user.tenantId, {
      clientId,
      title,
      assessedOn: req.body.assessedOn ?? null,
      assessorUserId: req.user.id,
    });

    await req.audit({
      action: Actions.ASSESSMENT_STARTED, outcome: 'ok',
      objectType: 'assessment', objectId: result.assessment.id,
      detail: { clientId, items: result.items, suggested: result.suggested },
    });
    return res.status(201).json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', can('assessments:view'), async (req, res, next) => {
  try {
    const result = await standardService.assessmentWithScore(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, result.assessment.clientId,
      { objectType: 'assessment', objectId: req.params.id })) return undefined;
    await req.audit({
      action: Actions.ASSESSMENT_READ, outcome: 'ok',
      objectType: 'assessment', objectId: req.params.id,
      detail: {
        clientId: result.assessment.clientId,
        score: result.score.score,
        coverage: result.score.coverage,
      },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/items/:id', can('assessments:edit'), async (req, res, next) => {
  try {
    const { rating, version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    if (rating !== null && rating !== undefined && !RATINGS.has(rating)) {
      return bad(res, 'rating must be one of satisfactory, needs_attention, at_risk, not_applicable');
    }

    if (await refuseForItem(req, res, req.params.id)) return undefined;

    const item = await standardStore.rateItem(req.user.tenantId, req.params.id, {
      rating: rating ?? null,
      comment: req.body.comment ?? null,
      // A rating a person set is theirs, even if a suggestion put it there
      // first. Confirming a suggestion is still a decision.
      source: req.body.confirmingSuggestion ? 'confirmed' : 'manual',
      ratedBy: req.user.id,
    }, version);

    await req.audit({
      action: Actions.ASSESSMENT_RATED, outcome: 'ok',
      objectType: 'assessment_item', objectId: item.id,
      detail: { rating: item.rating, source: item.source },
    });
    return res.json({ item });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:id/publish', can('assessments:add'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    if (await refuseForAssessment(req, res, req.params.id)) return undefined;
    const result = await standardService.publish(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.ASSESSMENT_PUBLISHED, outcome: 'ok',
      objectType: 'assessment', objectId: req.params.id,
      detail: {
        score: result.score.score,
        coverage: result.score.coverage,
        scored: result.score.scored,
        applicable: result.score.applicable,
      },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- initiatives ------------------------------------------------------------

router.get('/initiatives/all', can('assessments:view'), async (req, res, next) => {
  try {
    const initiatives = visibleRows(accessOf(req),
      await standardStore.listInitiatives(req.user.tenantId, {
        clientId: req.query.clientId ?? null,
        status: req.query.status ?? null,
      }));
    await req.audit({
      action: Actions.INITIATIVES_READ, outcome: 'ok',
      detail: { count: initiatives.length },
    });
    return res.json({ initiatives });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/items/:id/initiative', can('assessments:add'), async (req, res, next) => {
  try {
    if (await refuseForItem(req, res, req.params.id)) return undefined;
    const initiative = await standardService.raiseFromItem(
      req.user.tenantId, req.params.id, req.body, req.user.id,
    );
    await req.audit({
      action: Actions.INITIATIVE_RAISED, outcome: 'ok',
      objectType: 'initiative', objectId: initiative.id,
      detail: { clientId: initiative.clientId, from: 'assessment' },
    });
    return res.status(201).json({ initiative });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/initiatives', can('assessments:add'), async (req, res, next) => {
  try {
    const { clientId, title } = req.body ?? {};
    if (!clientId || !title) return bad(res, 'clientId and title are required');
    if (await refuse(req, res, clientId, { objectType: 'client' })) return undefined;
    const initiative = await standardStore.createInitiative(req.user.tenantId, {
      ...req.body, createdBy: req.user.id,
    });
    await req.audit({
      action: Actions.INITIATIVE_RAISED, outcome: 'ok',
      objectType: 'initiative', objectId: initiative.id,
      detail: { clientId, from: 'manual' },
    });
    return res.status(201).json({ initiative });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/initiatives/:id', can('assessments:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const before = await standardStore.findInitiative(req.user.tenantId, req.params.id);
    if (!before) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, before.clientId,
      { objectType: 'initiative', objectId: before.id })) return undefined;

    const initiative = await standardStore.updateInitiative(
      req.user.tenantId, req.params.id, req.body, version,
    );
    await req.audit({
      action: Actions.INITIATIVE_CHANGED, outcome: 'ok',
      objectType: 'initiative', objectId: initiative.id,
      detail: { status: initiative.status },
    });
    return res.json({ initiative });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
