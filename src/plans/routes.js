// Thin routes. The matrix is built in domain/planMatrix.js.

import express from 'express';

import * as planStore from '../stores/planStore.js';
import * as planService from './planService.js';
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

const INCLUSION = new Set(['yes', 'no', 'optional', 'addon']);

router.get('/', async (req, res, next) => {
  try {
    const plans = await planStore.listPlans(req.user.tenantId);
    await req.audit({ action: Actions.PLANS_READ, outcome: 'ok', detail: { count: plans.length } });
    return res.json({ plans });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/matrix', async (req, res, next) => {
  try {
    const matrix = await planService.matrix(req.user.tenantId);
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      detail: { features: matrix.featureCount, plans: matrix.plans.length, undecided: matrix.undecided },
    });
    return res.json(matrix);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/groups', async (req, res, next) => {
  try {
    return res.json({ groups: await planStore.listGroups(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/groups', requireAdmin, async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const group = await planStore.createGroup(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature_group', objectId: group.id, detail: { change: 'group created' },
    });
    return res.status(201).json({ group });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/features', async (req, res, next) => {
  try {
    return res.json({ features: await planStore.listFeatures(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/features', requireAdmin, async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const feature = await planStore.createFeature(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: feature.id,
      detail: { change: 'created', key, linkedToStandard: Boolean(feature.standardId) },
    });
    return res.status(201).json({ feature });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/features/:id', requireAdmin, async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const feature = await planStore.updateFeature(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: feature.id, detail: { change: 'updated' },
    });
    return res.json({ feature });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/features/:id', requireAdmin, async (req, res, next) => {
  try {
    await planStore.deleteFeature(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/features/:id/links', requireAdmin, async (req, res, next) => {
  try {
    const { kind, label } = req.body ?? {};
    if (!kind || !label) return bad(res, 'kind and label are required');
    const link = await planStore.addFeatureLink(req.user.tenantId, req.params.id, req.body);
    return res.status(201).json({ link });
  } catch (err) {
    return handle(err, res, next);
  }
});

// One cell of the grid. Sending no inclusion clears it back to undecided,
// which is deliberately not the same as a cross.
router.put('/:planId/features/:featureId', requireAdmin, async (req, res, next) => {
  try {
    const { included } = req.body ?? {};
    if (included && !INCLUSION.has(included)) {
      return bad(res, 'included must be yes, no, optional or addon');
    }
    const value = await planStore.setValue(
      req.user.tenantId, req.params.planId, req.params.featureId, req.body ?? {},
    );
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: req.params.planId,
      detail: { featureId: req.params.featureId, included: included ?? 'undecided' },
    });
    return res.json({ value });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const plan = await planStore.createPlan(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: plan.id, detail: { change: 'created', key },
    });
    return res.status(201).json({ plan });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const result = await planService.planDetail(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      objectType: 'plan', objectId: req.params.id,
      detail: { clients: result.clients.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const plan = await planStore.updatePlan(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: plan.id, detail: { change: 'updated' },
    });
    return res.json({ plan });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    await planStore.deletePlan(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- what a client is on ----------------------------------------------------

router.get('/clients/:clientId/plan', async (req, res, next) => {
  try {
    const result = await planService.forClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { onPlan: result.onPlan, included: result.counts.included },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId/plan', async (req, res, next) => {
  try {
    if (!req.body?.planId) return bad(res, 'planId is required');
    const clientPlan = await planStore.addClientPlan(req.user.tenantId, {
      ...req.body, clientId: req.params.clientId,
    });
    await req.audit({
      action: Actions.CLIENT_PLAN_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { planId: req.body.planId, change: 'added' },
    });
    return res.status(201).json({ clientPlan });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/client-plans/:id/end', async (req, res, next) => {
  try {
    const clientPlan = await planStore.endClientPlan(
      req.user.tenantId, req.params.id, req.body?.endedOn ?? null,
    );
    await req.audit({
      action: Actions.CLIENT_PLAN_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: clientPlan.clientId,
      detail: { planId: clientPlan.planId, change: 'ended' },
    });
    return res.json({ clientPlan });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
