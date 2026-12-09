// Thin routes. The scoring and the inheritance live in domain/alignment.js.

import express from 'express';

import * as standardStore from '../stores/standardStore.js';
import * as standardSignalStore from '../stores/standardSignalStore.js';
import * as standardService from './standardService.js';
import { SIGNALS, signalFor, validateRule } from '../domain/standardSignals.js';
import { requireAuth, can } from '../auth/guards.js';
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

// --- technology domains -----------------------------------------------------

router.get('/domains', can('standards:view'), async (req, res, next) => {
  try {
    const domains = await standardStore.listDomains(req.user.tenantId);
    await req.audit({ action: Actions.DOMAINS_READ, outcome: 'ok', detail: { count: domains.length } });
    return res.json({ domains });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/domains', can('standards:add'), async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const domain = await standardStore.createDomain(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.DOMAIN_CHANGED, outcome: 'ok',
      objectType: 'technology_domain', objectId: domain.id,
      detail: { change: 'created', key },
    });
    return res.status(201).json({ domain });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/domains/:id', can('standards:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const domain = await standardStore.updateDomain(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.DOMAIN_CHANGED, outcome: 'ok',
      objectType: 'technology_domain', objectId: domain.id, detail: { change: 'updated' },
    });
    return res.json({ domain });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/domains/:id', can('standards:delete'), async (req, res, next) => {
  try {
    await standardStore.deleteDomain(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.DOMAIN_CHANGED, outcome: 'ok',
      objectType: 'technology_domain', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the standards library --------------------------------------------------

router.get('/', can('standards:view'), async (req, res, next) => {
  try {
    const standards = await standardStore.listStandards(req.user.tenantId, {
      domainId: req.query.domainId ?? null,
    });
    await req.audit({ action: Actions.STANDARDS_READ, outcome: 'ok', detail: { count: standards.length } });
    return res.json({ standards });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', can('standards:view'), async (req, res, next) => {
  try {
    const standard = await standardStore.findStandard(req.user.tenantId, req.params.id);
    if (!standard) return res.status(404).json({ error: 'not found' });
    const impact = await standardService.impactOfChange(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.STANDARD_READ, outcome: 'ok',
      objectType: 'standard', objectId: req.params.id,
    });
    return res.json({ standard, impact });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/', can('standards:add'), async (req, res, next) => {
  try {
    const { domainId, key, title } = req.body ?? {};
    if (!domainId || !key || !title) return bad(res, 'domainId, key and title are required');
    const standard = await standardStore.createStandard(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.STANDARD_CHANGED, outcome: 'ok',
      objectType: 'standard', objectId: standard.id,
      detail: { change: 'created', key, weight: standard.weight },
    });
    return res.status(201).json({ standard });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('standards:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    // Who this will not reach, recorded at the moment of the change rather
    // than worked out afterwards.
    const impact = await standardService.impactOfChange(req.user.tenantId, req.params.id);
    const standard = await standardStore.updateStandard(
      req.user.tenantId, req.params.id, req.body, version,
    );
    await req.audit({
      action: Actions.STANDARD_CHANGED, outcome: 'ok',
      objectType: 'standard', objectId: standard.id,
      detail: { change: 'updated', willNotChange: impact.willNotChangeCount },
    });
    return res.json({ standard, impact });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', can('standards:delete'), async (req, res, next) => {
  try {
    await standardStore.deleteStandard(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.STANDARD_CHANGED, outcome: 'ok',
      objectType: 'standard', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// What each system has declared it can measure, and which standard
// each one is already answering. Read by the screen that maps them,
// so the catalogue is never typed twice.
router.get('/signals/catalogue', can('standards:view'), async (req, res, next) => {
  try {
    return res.json({
      signals: SIGNALS.map((signal) => ({
        source: signal.source,
        key: signal.key,
        name: signal.name,
        type: signal.type,
        unit: signal.unit ?? null,
        higherIsBetter: signal.higherIsBetter ?? null,
        about: signal.about,
      })),
      mapped: Object.fromEntries(await standardSignalStore.byStandard(req.user.tenantId)),
    });
  } catch (err) {
    return next(err);
  }
});

// Which measurement answers this standard, and what counts as met.
router.put('/:id/signal', can('standards:edit'), async (req, res, next) => {
  try {
    const { source, signalKey, rule } = req.body ?? {};
    const signal = signalFor(source, signalKey);
    if (!signal) return res.status(400).json({ error: 'That is not a signal this reads.' });

    // Checked here rather than when a sync runs. A rule that could
    // never produce a rating is refused at the point somebody writes
    // it, instead of going quiet at 3am.
    const wrong = validateRule(signal, rule);
    if (wrong) return res.status(400).json({ error: wrong });

    const saved = await standardSignalStore.setForStandard(req.user.tenantId, {
      standardId: req.params.id, source, signalKey, rule, createdBy: req.user.id,
    });

    await req.audit({
      action: Actions.STANDARD_CHANGED,
      outcome: 'ok',
      objectType: 'standard',
      objectId: req.params.id,
      detail: { signal: `${source}:${signalKey}`, rule },
    });

    return res.json(saved);
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id/signal', can('standards:delete'), async (req, res, next) => {
  try {
    const removed = await standardSignalStore.clearForStandard(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.STANDARD_CHANGED,
      outcome: removed > 0 ? 'ok' : 'noop',
      objectType: 'standard',
      objectId: req.params.id,
      detail: { signal: null },
    });
    return res.json({ removed });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/links', can('standards:add'), async (req, res, next) => {
  try {
    const { kind, label } = req.body ?? {};
    if (!kind || !label) return bad(res, 'kind and label are required');
    if (kind === 'process' && !req.body.processTemplateId) {
      return bad(res, 'a process link needs a process');
    }
    if (kind !== 'process' && !req.body.url) return bad(res, 'a link needs a url');
    const link = await standardStore.addLink(req.user.tenantId, req.params.id, req.body);
    await req.audit({
      action: Actions.STANDARD_CHANGED, outcome: 'ok',
      objectType: 'standard', objectId: req.params.id,
      detail: { change: 'link added', kind },
    });
    return res.status(201).json({ link });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/links/:id', can('standards:delete'), async (req, res, next) => {
  try {
    await standardStore.removeLink(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
