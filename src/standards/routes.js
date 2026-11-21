// Thin routes. The scoring and the inheritance live in domain/alignment.js.

import express from 'express';

import * as standardStore from '../stores/standardStore.js';
import * as standardService from './standardService.js';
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

const RATINGS = new Set(['satisfactory', 'needs_attention', 'at_risk', 'not_applicable']);

// --- technology domains -----------------------------------------------------

router.get('/domains', async (req, res, next) => {
  try {
    const domains = await standardStore.listDomains(req.user.tenantId);
    await req.audit({ action: Actions.DOMAINS_READ, outcome: 'ok', detail: { count: domains.length } });
    return res.json({ domains });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/domains', requireAdmin, async (req, res, next) => {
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

router.patch('/domains/:id', requireAdmin, async (req, res, next) => {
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

router.delete('/domains/:id', requireAdmin, async (req, res, next) => {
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

router.get('/', async (req, res, next) => {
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

router.get('/:id', async (req, res, next) => {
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

router.post('/', requireAdmin, async (req, res, next) => {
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

router.patch('/:id', requireAdmin, async (req, res, next) => {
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

router.delete('/:id', requireAdmin, async (req, res, next) => {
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

router.post('/:id/links', requireAdmin, async (req, res, next) => {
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

router.delete('/links/:id', requireAdmin, async (req, res, next) => {
  try {
    await standardStore.removeLink(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
