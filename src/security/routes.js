// Thin routes. Every rule lives in domain/clientLinks.js,
// domain/huntressCoverage.js, domain/domainAuthentication.js or the
// service.
//
// The joining and mapping routes take the vendor in the path rather
// than having one set per vendor, because the three jobs are the same
// three whichever system is answering.

import express from 'express';

import * as securityService from './securityService.js';
import { requireAuth, can } from '../auth/guards.js';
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

router.get('/clients/:id', can('security:view'), async (req, res, next) => {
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
router.get('/clients/:id/agents', can('security:view'), async (req, res, next) => {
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

router.get('/clients/:id/domains', can('security:view'), async (req, res, next) => {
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
router.post('/clients/:id/domains/adopt', can('security:add'), async (req, res, next) => {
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

router.use(requireAuth);

router.get('/sources', can('security:setup'), (req, res) => res.json({ sources: securityService.SOURCE_KEYS }));

router.get('/sources/:source/organisations', can('security:setup'), async (req, res, next) => {
  try {
    return res.json(await securityService.matchingView(
      req.audit, req.user.tenantId, req.params.source,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sources/:source/organisations/accept', can('security:setup'), async (req, res, next) => {
  try {
    return res.json(await securityService.acceptProposals(
      req.audit, req.user.tenantId, req.params.source,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/sources/:source/clients/:id/link', can('security:edit'), async (req, res, next) => {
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
router.post('/sources/:source/clients/confirm', can('security:setup'), async (req, res, next) => {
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

router.post('/sources/:source/clients/:id/confirm', can('security:setup'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;
    return res.json(await securityService.confirmLink(
      req.audit, req.user.tenantId, req.params.source, req.params.id, req.user.id,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/sources/:source/clients/:id/link', can('security:setup'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;
    return res.json(await securityService.unlinkClient(
      req.audit, req.user.tenantId, req.params.source, req.params.id,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/mapping', can('security:setup'), async (req, res, next) => {
  try {
    return res.json(await securityService.mappingView(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/mapping/:source/:productKey', can('security:edit'), async (req, res, next) => {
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

router.delete('/mapping/feature/:featureId', can('security:setup'), async (req, res, next) => {
  try {
    return res.json(await securityService.clearFeatureSource(
      req.audit, req.user.tenantId, req.params.featureId,
    ));
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- evidence: what a person says is true for one client -----------------
//
// Checked against the client before anything is written, the same as a
// read. Somebody who cannot see a client cannot record against them.

router.put('/clients/:id/items/:itemId', can('security:edit'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const saved = await securityService.recordEvidence(req.user.tenantId, client.id,
      req.params.itemId, req.body ?? {}, req.user.id);

    await req.audit({
      action: Actions.SECURITY_EVIDENCE_RECORDED,
      outcome: 'ok',
      objectType: 'security_item',
      objectId: req.params.itemId,
      clientId: client.id,
      // The state, the dates and what the client said, none of which is
      // sensitive on its own. Never the notes: those carry whatever
      // somebody typed about a client's defences, and the audit log is
      // not the place to copy that to.
      detail: {
        state: saved.state,
        checkedOn: saved.checkedOn,
        reviewDue: saved.reviewDue,
        // Worth a trail of its own. Whether a gap was put to the client,
        // and when, is the fact that gets asked about afterwards.
        raisedOn: saved.raisedOn ?? null,
        clientResponse: saved.clientResponse ?? null,
      },
    });
    return res.json(saved);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/clients/:id/items/:itemId', can('security:delete'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const gone = await securityService.clearEvidence(req.user.tenantId, client.id,
      req.params.itemId);
    await req.audit({
      action: Actions.SECURITY_EVIDENCE_RECORDED,
      outcome: 'ok',
      objectType: 'security_item',
      objectId: req.params.itemId,
      clientId: client.id,
      detail: { withdrawn: true },
    });
    return res.json(gone);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the headings and items themselves ------------------------------------
//
// Lindentech's shape, not a client's, so these are admin and carry no
// client id. Changing one changes every client's Security section at
// once, which is the point and is also why it is not on a client page.

router.get('/shape', can('security:setup'), async (req, res, next) => {
  try {
    return res.json(await securityService.shape(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

const shaped = async (req, res, next, run, what) => {
  try {
    const result = await run();
    await req.audit({
      action: Actions.SECURITY_SHAPE_CHANGED,
      outcome: 'ok',
      objectType: what.objectType,
      objectId: result?.id ?? what.objectId ?? null,
      detail: what.detail,
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
};

router.post('/areas', can('security:setup'), (req, res, next) => shaped(req, res, next,
  () => securityService.createArea(req.user.tenantId, req.body ?? {}, req.user.id),
  { objectType: 'security_area', detail: { created: req.body?.name ?? null } }));

router.patch('/areas/:areaId', can('security:edit'), (req, res, next) => shaped(req, res, next,
  () => securityService.updateArea(req.user.tenantId, req.params.areaId, req.body ?? {}),
  { objectType: 'security_area', objectId: req.params.areaId, detail: { changed: true } }));

router.delete('/areas/:areaId', can('security:delete'), (req, res, next) => shaped(req, res, next,
  () => securityService.removeArea(req.user.tenantId, req.params.areaId),
  { objectType: 'security_area', objectId: req.params.areaId, detail: { removed: true } }));

router.post('/items', can('security:setup'), (req, res, next) => shaped(req, res, next,
  () => securityService.createItem(req.user.tenantId, req.body ?? {}, req.user.id),
  { objectType: 'security_item', detail: { created: req.body?.name ?? req.body?.featureId ?? null } }));

router.patch('/items/:itemId', can('security:edit'), (req, res, next) => shaped(req, res, next,
  () => securityService.updateItem(req.user.tenantId, req.params.itemId, req.body ?? {}),
  { objectType: 'security_item', objectId: req.params.itemId, detail: { changed: true } }));

router.delete('/items/:itemId', can('security:delete'), (req, res, next) => shaped(req, res, next,
  () => securityService.removeItem(req.user.tenantId, req.params.itemId),
  { objectType: 'security_item', objectId: req.params.itemId, detail: { removed: true } }));

export default router;
