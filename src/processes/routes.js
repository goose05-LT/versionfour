// Thin routes. The inheritance rules live in domain/processInheritance.js.

import express from 'express';

import * as processStore from '../stores/processStore.js';
import * as processService from './processService.js';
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

// --- the Lindentech standard ------------------------------------------------

router.get('/templates', can('processes:view'), async (req, res, next) => {
  try {
    return res.json({ templates: await processStore.listTemplates(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/templates/:id', can('processes:view'), async (req, res, next) => {
  try {
    const result = await processService.templateWithSteps(req.user.tenantId, req.params.id);
    if (!result) return res.status(404).json({ error: 'not found' });
    await req.audit({
      action: Actions.PROCESS_READ,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: req.params.id,
      detail: { steps: result.steps.length, clients: result.clients },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/templates', can('processes:setup'), async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (name === '') return res.status(400).json({ error: 'A name is required' });
    const key = String(req.body?.key ?? name).trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

    const template = await processStore.createTemplate(req.user.tenantId, {
      key,
      name,
      summary: typeof req.body?.summary === 'string' ? req.body.summary.trim() || null : null,
      category: String(req.body?.category ?? 'general').trim() || 'general',
    });
    await req.audit({
      action: Actions.PROCESS_TEMPLATE_CHANGED,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: template.id,
      detail: { created: true, name },
    });
    return res.status(201).json({ template });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/templates/:id', can('processes:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    const template = await processStore.updateTemplate(req.user.tenantId, req.params.id, version, {
      name: typeof req.body?.name === 'string' ? req.body.name.trim() : undefined,
      summary: req.body?.summary === undefined ? undefined : (req.body.summary || null),
      category: typeof req.body?.category === 'string' ? req.body.category.trim() : undefined,
      published: req.body?.published === undefined ? undefined : req.body.published === true,
    });
    await req.audit({
      action: Actions.PROCESS_TEMPLATE_CHANGED,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: template.id,
      detail: { name: template.name, published: Boolean(template.publishedAt) },
    });
    return res.json({ template });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Who this edit reaches, and who it does not. Asked before the edit, not
// discovered after it.
router.get('/templates/:id/steps/:stepId/impact', can('processes:setup'), async (req, res, next) => {
  try {
    return res.json(await processService.impactOfStep(
      req.user.tenantId, req.params.id, req.params.stepId,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/templates/:id/steps', can('processes:setup'), async (req, res, next) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    if (title === '') return res.status(400).json({ error: 'A title is required' });
    const existing = await processStore.templateSteps(req.user.tenantId, req.params.id);
    // Spaced by ten, so a client can insert between two standard steps
    // without anything Lindentech owns being renumbered.
    const position = Number.isFinite(Number.parseInt(req.body?.position, 10))
      ? Number.parseInt(req.body.position, 10)
      : (existing.length === 0 ? 10 : Math.max(...existing.map((s) => s.position)) + 10);

    const step = await processStore.addTemplateStep(req.user.tenantId, req.params.id, {
      position,
      title,
      detail: typeof req.body?.detail === 'string' ? req.body.detail.trim() || null : null,
      required: req.body?.required !== false,
    });
    await req.audit({
      action: Actions.PROCESS_TEMPLATE_CHANGED,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: req.params.id,
      detail: { stepAdded: title, position },
    });
    return res.status(201).json({ step });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/templates/:id/steps/:stepId', can('processes:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });

    const impact = await processService.impactOfStep(
      req.user.tenantId, req.params.id, req.params.stepId,
    );
    const step = await processStore.updateTemplateStep(req.user.tenantId, req.params.stepId, version, {
      title: typeof req.body?.title === 'string' ? req.body.title.trim() : undefined,
      detail: req.body?.detail === undefined ? undefined : (req.body.detail || null),
      position: req.body?.position === undefined ? undefined : Number.parseInt(req.body.position, 10),
      required: req.body?.required === undefined ? undefined : req.body.required !== false,
    });

    await req.audit({
      action: Actions.PROCESS_TEMPLATE_CHANGED,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: req.params.id,
      // Recorded because the consequence of a standard edit is the
      // interesting part, not the wording.
      detail: {
        stepChanged: step.title,
        clientsAffected: impact.willChange,
        clientsUnaffected: impact.willNotChange,
      },
    });
    return res.json({ step, impact });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/templates/:id/steps/:stepId', can('processes:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    await processStore.removeTemplateStep(req.user.tenantId, req.params.stepId, version);
    await req.audit({
      action: Actions.PROCESS_TEMPLATE_CHANGED,
      outcome: 'ok',
      objectType: 'process_template',
      objectId: req.params.id,
      detail: { stepRemoved: req.params.stepId },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- what a client does -----------------------------------------------------

// A run and a client process both belong to a client, and neither says
// so in the url. Both are looked up before anything is read or
// changed, because entitlement is checked against the client and
// something has to say which client that is.
//
// Returns true when it has answered, like refuse itself. A run that
// does not exist is left to the handler, so a missing row and a
// refused one keep answering the same way they already did.
async function refuseForRun(req, res, runId) {
  const run = await processStore.findRun(req.user.tenantId, runId);
  if (!run) return false;
  return refuse(req, res, run.clientId, { objectType: 'process_run', objectId: runId });
}

async function refuseForProcess(req, res, clientProcessId) {
  const process = await processStore.findClientProcess(req.user.tenantId, clientProcessId);
  if (!process) return false;
  return refuse(req, res, process.clientId,
    { objectType: 'client_process', objectId: clientProcessId });
}

router.get('/clients/:clientId', can('processes:view'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const { processes, summary } = await processService
      .listForClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.PROCESS_READ,
      outcome: 'ok',
      objectType: 'client_processes',
      clientId: req.params.clientId,
      // Counted apart, because the list now includes the standards
      // this client does not follow and "returned 14" would stop
      // meaning "14 processes are set up here".
      detail: {
        returned: processes.length,
        adopted: processes.filter((p) => p.standing !== 'notAdopted').length,
      },
    });
    return res.json({
      processes,
      summary,
      runs: await processStore.listRuns(req.user.tenantId, req.params.clientId),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId/adopt', can('processes:setup'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const templateId = req.body?.templateId;
    const process = templateId
      ? await processStore.adoptTemplate(req.user.tenantId, req.params.clientId, templateId)
      : await processStore.createClientProcess(req.user.tenantId, req.params.clientId, {
        name: String(req.body?.name ?? '').trim() || 'Untitled process',
        summary: typeof req.body?.summary === 'string' ? req.body.summary.trim() || null : null,
      });

    await req.audit({
      action: Actions.PROCESS_ADOPTED,
      outcome: 'ok',
      objectType: 'client_process',
      objectId: process.id,
      clientId: req.params.clientId,
      detail: { templateId: templateId ?? null, clientOnly: !templateId },
    });
    return res.status(201).json({ process });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:clientProcessId', can('processes:view'), async (req, res, next) => {
  try {
    const result = await processService.clientProcess(req.user.tenantId, req.params.clientProcessId);
    if (!result) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, result.process.clientId,
      { objectType: 'client_process', objectId: req.params.clientProcessId })) return undefined;
    await req.audit({
      action: Actions.PROCESS_READ,
      outcome: 'ok',
      objectType: 'client_process',
      objectId: req.params.clientProcessId,
      clientId: result.process.clientId,
      detail: { steps: result.steps.length, changes: result.divergence.changes },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// An override, a removal or an extra step. Every one needs a reason.
router.post('/:clientProcessId/steps', can('processes:setup'), async (req, res, next) => {
  try {
    const action = ['override', 'remove', 'extra'].includes(req.body?.action) ? req.body.action : null;
    if (!action) return res.status(400).json({ error: 'action must be override, remove or extra' });
    if (await refuseForProcess(req, res, req.params.clientProcessId)) return undefined;

    const reason = String(req.body?.reason ?? '').trim();
    if (reason === '') {
      return res.status(400).json({
        error: 'Say why this client does it differently. A divergence nobody can explain later is worse than none.',
      });
    }
    if (action !== 'extra' && !req.body?.templateStepId) {
      return res.status(400).json({ error: 'templateStepId is required to override or remove a standard step' });
    }
    if (action === 'extra' && String(req.body?.title ?? '').trim() === '') {
      return res.status(400).json({ error: 'An extra step needs a title' });
    }

    const saved = await processService.decideStep(req, req.user.tenantId, req.params.clientProcessId, {
      action,
      templateStepId: req.body?.templateStepId ?? null,
      position: req.body?.position === undefined ? null : Number.parseInt(req.body.position, 10),
      title: typeof req.body?.title === 'string' ? req.body.title.trim() || null : null,
      detail: typeof req.body?.detail === 'string' ? req.body.detail.trim() || null : null,
      required: req.body?.required === undefined ? null : req.body.required !== false,
      reason,
    });
    return res.status(201).json({ step: saved });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Back to the standard.
router.delete('/:clientProcessId/steps/:stepId', can('processes:delete'), async (req, res, next) => {
  try {
    if (await refuseForProcess(req, res, req.params.clientProcessId)) return undefined;
    await processService.clearDecision(req, req.user.tenantId, req.params.clientProcessId, req.params.stepId);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- runs -------------------------------------------------------------------

router.post('/:clientProcessId/runs', can('processes:add'), async (req, res, next) => {
  try {
    if (await refuseForProcess(req, res, req.params.clientProcessId)) return undefined;
    const run = await processService.startRun(req, req.user.tenantId, req.params.clientProcessId, {
      label: typeof req.body?.label === 'string' ? req.body.label.trim() || null : null,
    });
    if (!run) return res.status(404).json({ error: 'not found' });
    return res.status(201).json({ run });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/runs/:runId', can('processes:view'), async (req, res, next) => {
  try {
    if (await refuseForRun(req, res, req.params.runId)) return undefined;
    const result = await processService.runWithProgress(req.user.tenantId, req.params.runId);
    if (!result) return res.status(404).json({ error: 'not found' });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/runs/:runId/items/:stepRef', can('processes:edit'), async (req, res, next) => {
  try {
    if (await refuseForRun(req, res, req.params.runId)) return undefined;
    const result = await processService.markItem(
      req, req.user.tenantId, req.params.runId,
      decodeURIComponent(req.params.stepRef), req.body,
    );
    if (!result) return res.status(404).json({ error: 'not found' });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/runs/:runId/finish', can('processes:add'), async (req, res, next) => {
  try {
    if (await refuseForRun(req, res, req.params.runId)) return undefined;
    const finished = await processService.finishRun(req, req.user.tenantId, req.params.runId, {
      abandoned: req.body?.abandoned === true,
    });
    if (!finished) return res.status(404).json({ error: 'not found' });
    return res.json({ run: finished });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
