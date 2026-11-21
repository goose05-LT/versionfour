// Thin routes. The progress and completion rules live in domain/onboarding.js.

import express from 'express';

import * as onboardingStore from '../stores/onboardingStore.js';
import * as onboardingService from './onboardingService.js';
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

const STATES = new Set(['pending', 'done', 'skipped', 'blocked']);

// --- roles ------------------------------------------------------------------

router.get('/roles', async (req, res, next) => {
  try {
    return res.json({ roles: await onboardingStore.listRoles(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/roles', requireAdmin, async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const role = await onboardingStore.createRole(req.user.tenantId, req.body);
    return res.status(201).json({ role });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the template -----------------------------------------------------------

router.get('/templates', async (req, res, next) => {
  try {
    const templates = await onboardingStore.listTemplates(req.user.tenantId);
    await req.audit({ action: Actions.ONBOARDING_READ, outcome: 'ok', detail: { count: templates.length } });
    return res.json({ templates });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/templates', requireAdmin, async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const template = await onboardingStore.createTemplate(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.ONBOARDING_TEMPLATE_CHANGED, outcome: 'ok',
      objectType: 'onboarding_template', objectId: template.id,
      detail: { change: 'created', key },
    });
    return res.status(201).json({ template });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/templates/:id', async (req, res, next) => {
  try {
    const result = await onboardingService.templateWithSteps(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });
    await req.audit({
      action: Actions.ONBOARDING_READ, outcome: 'ok',
      objectType: 'onboarding_template', objectId: req.params.id,
      detail: { steps: result.steps.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/templates/:id/steps', requireAdmin, async (req, res, next) => {
  try {
    if (!req.body?.title) return bad(res, 'title is required');
    const step = await onboardingStore.addTemplateStep(req.user.tenantId, req.params.id, req.body);
    await req.audit({
      action: Actions.ONBOARDING_TEMPLATE_CHANGED, outcome: 'ok',
      objectType: 'onboarding_template', objectId: req.params.id,
      detail: { change: 'step added', hasRole: Boolean(step.roleId) },
    });
    return res.status(201).json({ step });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/template-steps/:id', requireAdmin, async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const step = await onboardingStore.updateTemplateStep(
      req.user.tenantId, req.params.id, req.body, version,
    );
    await req.audit({
      action: Actions.ONBOARDING_TEMPLATE_CHANGED, outcome: 'ok',
      objectType: 'onboarding_template_step', objectId: step.id, detail: { change: 'updated' },
    });
    return res.json({ step });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/template-steps/:id', requireAdmin, async (req, res, next) => {
  try {
    await onboardingStore.removeTemplateStep(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- a run ------------------------------------------------------------------

router.get('/runs', async (req, res, next) => {
  try {
    const runs = await onboardingStore.listRuns(req.user.tenantId, {
      clientId: req.query.clientId ?? null,
      status: req.query.status ?? null,
    });
    await req.audit({ action: Actions.ONBOARDING_READ, outcome: 'ok', detail: { count: runs.length } });
    return res.json({ runs });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/runs', async (req, res, next) => {
  try {
    const { clientId, name } = req.body ?? {};
    if (!clientId || !name) return bad(res, 'clientId and name are required');
    const result = await onboardingService.start(req.user.tenantId, {
      ...req.body, ownerUserId: req.body.ownerUserId ?? req.user.id,
    });
    await req.audit({
      action: Actions.ONBOARDING_STARTED, outcome: 'ok',
      objectType: 'client_onboarding', objectId: result.onboarding.id,
      detail: { clientId, steps: result.steps },
    });
    return res.status(201).json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/runs/:id', async (req, res, next) => {
  try {
    const result = await onboardingService.runWithProgress(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });
    await req.audit({
      action: Actions.ONBOARDING_READ, outcome: 'ok',
      objectType: 'client_onboarding', objectId: req.params.id,
      detail: {
        clientId: result.onboarding.clientId,
        percent: result.progress.percent,
        requiredOutstanding: result.progress.requiredOutstanding,
      },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/runs/:id/steps', async (req, res, next) => {
  try {
    if (!req.body?.title) return bad(res, 'title is required');
    const step = await onboardingStore.addRunStep(req.user.tenantId, req.params.id, req.body);
    return res.status(201).json({ step });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Skipping and blocking both need a reason, the same rule as an override.
router.patch('/steps/:id', async (req, res, next) => {
  try {
    const { state, version, note } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    if (!STATES.has(state)) return bad(res, 'state must be pending, done, skipped or blocked');
    if ((state === 'skipped' || state === 'blocked') && !String(note ?? '').trim()) {
      return bad(res, `a ${state} step needs a reason`);
    }

    const result = await onboardingService.settle(req.user.tenantId, req.params.id, {
      ...req.body, settledBy: req.user.id,
    });

    await req.audit({
      action: Actions.ONBOARDING_STEP_SETTLED, outcome: 'ok',
      objectType: 'client_onboarding_step', objectId: req.params.id,
      detail: { state, requiredOutstanding: result.progress.requiredOutstanding },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/runs/:id/report', async (req, res, next) => {
  try {
    const report = await onboardingService.report(req.user.tenantId, req.params.id);
    if (!report) return res.status(404).json({ error: 'not found' });
    await req.audit({
      action: Actions.ONBOARDING_READ, outcome: 'ok',
      objectType: 'client_onboarding', objectId: req.params.id,
      detail: { report: true, complete: report.progress.complete },
    });
    return res.json({ report });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Finishing is a person's statement, not a side effect of the last tick.
router.post('/runs/:id/finish', async (req, res, next) => {
  try {
    const { version, status } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const next_ = status ?? 'complete';
    if (!['in_progress', 'complete', 'abandoned'].includes(next_)) {
      return bad(res, 'status must be in_progress, complete or abandoned');
    }

    const result = await onboardingService.runWithProgress(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });

    if (next_ === 'complete' && result.progress.requiredOutstanding > 0 && !req.body.anyway) {
      return res.status(409).json({
        error: `${result.progress.requiredOutstanding} required steps are still outstanding`,
        requiredOutstanding: result.progress.requiredOutstanding,
      });
    }

    const onboarding = await onboardingStore.finishRun(
      req.user.tenantId, req.params.id, next_, version,
    );

    await req.audit({
      action: Actions.ONBOARDING_COMPLETED, outcome: 'ok',
      objectType: 'client_onboarding', objectId: onboarding.id,
      detail: {
        status: next_,
        requiredOutstanding: result.progress.requiredOutstanding,
        forced: Boolean(req.body.anyway),
      },
    });
    return res.json({ onboarding });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
