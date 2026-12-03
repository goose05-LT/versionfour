// Thin routes. Every rule lives in domain/clientLinks.js,
// domain/huntressCoverage.js, domain/domainAuthentication.js or the
// service.
//
// The joining and mapping routes take the vendor in the path rather
// than having one set per vendor, because the three jobs are the same
// three whichever system is answering.

import express from 'express';

import * as securityService from './securityService.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
import { refuse } from '../auth/entitlement.js';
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
  if (err.name === 'HuntressError' || err.name === 'EasyDmarcError') {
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
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const result = await securityService.forClient(req.user.tenantId, req.params.id);

    // Reads are logged here, not just writes. Somebody opening a
    // client's security posture is the event worth having a trail of.
    await req.audit({
      action: Actions.CLIENT_SECURITY_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: req.params.id,
      detail: {
        features: result.features.length,
        joined: result.sources.filter((s) => s.link).map((s) => s.key),
      },
    });

    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// The domains we have documented, against the ones EasyDMARC is
// watching. A read of client data, so it is checked and logged like
// one, and open to anybody who can see the client.

// The machines we have documented, against the machines Huntress is
// protecting. A read of client data, checked and logged like one.
router.get('/clients/:id/agents', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const result = await securityService.agentsForClient(req.user.tenantId, req.params.id);

    await req.audit({
      action: Actions.CLIENT_SECURITY_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: req.params.id,
      detail: { assets: result.counts.documented, agents: result.counts.agents },
    });

    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/clients/:id/domains', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const result = await securityService.domainsForClient(req.user.tenantId, req.params.id);

    await req.audit({
      action: Actions.CLIENT_SECURITY_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: req.params.id,
      detail: { domains: result.counts.documented, watched: result.counts.watched },
    });

    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// Writing down a domain EasyDMARC has and we do not. Documenting a
// client is what a technician does here, so this is not an
// administrator action, but it does create a record and is audited as
// one.
router.post('/clients/:id/domains/adopt', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const asset = await securityService.adoptDomain(
      req.audit, req.user.tenantId, req.params.id, req.body?.domain, { userId: req.user.id },
    );
    return res.status(201).json(asset);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- joining, and saying which product answers what ---------------------
//
// Administrators only. Joining a client to an organisation decides
// whose security posture appears on whose page.

router.use(requireAdmin);

router.get('/sources', (req, res) => res.json({ sources: securityService.SOURCE_KEYS }));

router.get('/sources/:source/organisations', async (req, res, next) => {
  try {
    return res.json(await securityService.matchingView(
      req.audit, req.user.tenantId, req.params.source,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sources/:source/organisations/accept', async (req, res, next) => {
  try {
    return res.json(await securityService.acceptProposals(
      req.audit, req.user.tenantId, req.params.source,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/sources/:source/clients/:id/link', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    return res.json(await securityService.linkClient(
      req.audit, req.user.tenantId, req.params.source, {
        clientId: req.params.id,
        externalId: req.body?.externalId,
        externalName: req.body?.externalName ?? null,
        userId: req.user.id,
      },
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

// Several at once. Confirming is a person saying they have looked at
// the list, and looking at a list is one act rather than sixty.
// An empty clientIds means every one still matched by name.
router.post('/sources/:source/clients/confirm', async (req, res, next) => {
  try {
    // Named clients only, and only the ones this person may see. An
    // empty list still means "every one still matched by name", which
    // the service narrows the same way.
    const asked = Array.isArray(req.body?.clientIds) ? req.body.clientIds : [];
    const allowed = asked.filter((id) => req.canSeeClient(id));
    if (asked.length > 0 && allowed.length === 0) {
      return res.status(404).json({ error: 'not found' });
    }
    return res.json(await securityService.confirmLinks(
      req.audit, req.user.tenantId, req.params.source,
      allowed, req.user.id, { canSee: (id) => req.canSeeClient(id) },
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sources/:source/clients/:id/confirm', async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;
    return res.json(await securityService.confirmLink(
      req.audit, req.user.tenantId, req.params.source, req.params.id, req.user.id,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/sources/:source/clients/:id/link', async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;
    return res.json(await securityService.unlinkClient(
      req.audit, req.user.tenantId, req.params.source, req.params.id,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/mapping', async (req, res, next) => {
  try {
    return res.json(await securityService.mappingView(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/mapping/:source/:productKey', async (req, res, next) => {
  try {
    return res.json(await securityService.setFeatureSource(req.audit, req.user.tenantId, {
      source: req.params.source,
      productKey: req.params.productKey,
      featureId: req.body?.featureId,
      userId: req.user.id,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/mapping/feature/:featureId', async (req, res, next) => {
  try {
    return res.json(await securityService.clearFeatureSource(
      req.audit, req.user.tenantId, req.params.featureId,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
