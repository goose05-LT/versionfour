// Thin routes. Every rule lives in domain/clientLinks.js,
// domain/huntressCoverage.js or the service.

import express from 'express';

import * as securityService from './securityService.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';
import * as clientStore from '../stores/clientStore.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.status === 400) return res.status(400).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.name === 'ConnectorNotConfigured') {
    return res.status(503).json({ error: err.message, needsConnector: true });
  }
  if (err.name === 'HuntressError') {
    return res.status(err.status >= 500 ? 502 : err.status)
      .json({ error: err.message, detail: err.detail ?? null });
  }
  return next(err);
}

// --- the client Security section ----------------------------------------

router.get('/clients/:id', async (req, res, next) => {
  try {
    // Entitlement is checked against the client, on the server, before
    // any of this leaves. A client the user cannot see returns the same
    // 404 as one that does not exist.
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });

    const result = await securityService.forClient(req.user.tenantId, req.params.id);

    // Reads are logged here, not just writes. Somebody opening a
    // client's security posture is the event worth having a trail of.
    await req.audit({
      action: Actions.CLIENT_SECURITY_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: req.params.id,
      detail: { features: result.features.length, joined: Boolean(result.link) },
    });

    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- joining, and saying which product answers what ---------------------
//
// Administrators only. Joining a client to a Huntress organisation
// decides whose security posture appears on whose page.

router.use(requireAdmin);

router.get('/huntress/organisations', async (req, res, next) => {
  try {
    return res.json(await securityService.matchingView(req.audit, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/huntress/organisations/accept', async (req, res, next) => {
  try {
    return res.json(await securityService.acceptProposals(req.audit, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/huntress/clients/:id/link', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });

    const link = await securityService.linkClient(req.audit, req.user.tenantId, {
      clientId: req.params.id,
      externalId: req.body?.externalId,
      externalName: req.body?.externalName ?? null,
      userId: req.user.id,
    });
    return res.json(link);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/huntress/clients/:id/confirm', async (req, res, next) => {
  try {
    return res.json(await securityService.confirmLink(
      req.audit, req.user.tenantId, req.params.id, req.user.id,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/huntress/clients/:id/link', async (req, res, next) => {
  try {
    return res.json(await securityService.unlinkClient(req.audit, req.user.tenantId, req.params.id));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/huntress/mapping', async (req, res, next) => {
  try {
    return res.json(await securityService.mappingView(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/huntress/mapping/:sourceKey', async (req, res, next) => {
  try {
    return res.json(await securityService.setFeatureSource(req.audit, req.user.tenantId, {
      featureId: req.body?.featureId,
      sourceKey: req.params.sourceKey,
      userId: req.user.id,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/huntress/mapping/feature/:featureId', async (req, res, next) => {
  try {
    return res.json(await securityService.clearFeatureSource(
      req.audit, req.user.tenantId, req.params.featureId,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
