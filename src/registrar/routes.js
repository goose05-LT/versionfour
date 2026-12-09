// The registrar: what Synergy Wholesale holds, joined to what we document.
//
// Administrators only, and that is a decision rather than an oversight.
// Entitlement narrows the assets a person sees, but it cannot narrow
// Synergy's side: their account is flat, so a technician who may see three
// clients would be shown every domain Lindentech hold with the other
// clients' marked "nobody has documented this". The list of domains an MSP
// registers is a client list. Until there is a per-client view of this,
// the whole-account view is an administrator's screen.

import express from 'express';

import * as registrarService from './registrarService.js';
import { requireAuth, can } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';

const router = express.Router();

router.use(requireAuth);

// Read only, and nothing is created from it. The import is a separate
// decision and will be a separate route.
// Served from the snapshot. The join against what we document is redone
// every time, because that side changes the moment somebody writes a
// domain down; only Synergy's own answer is held.
router.get('/synergy/preview', can('domains:view'), async (req, res, next) => {
  try {
    const result = await registrarService.preview(req, req.user.tenantId, {
      access: accessOf(req),
    });
    // 200 even when Synergy could not be reached, because the join is
    // still a true and useful answer about what we document. `reached`
    // says which, and the screen reads it.
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Ask Synergy again, now.
//
// A POST, and a route of its own rather than ?fresh=1 on the GET, because
// this is the one thing on the screen that calls somebody else's API. A
// read that costs ten seconds of a vendor's time should be something a
// person chose, visible in the audit log as its own act, and never
// something a refresh of the browser does forty times a day.
router.post('/synergy/read-again', can('domains:edit'), async (req, res, next) => {
  try {
    const result = await registrarService.preview(req, req.user.tenantId, {
      access: accessOf(req),
      refresh: true,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Write a domain down against a client, so the certificates for it find
// their way there on the next read. One client, any number of its
// domains, because a client with eight of them is the normal case.
//
// Never trust a computed value from the client: the body carries names
// and a client id and nothing else. Which domains Synergy actually
// holds, what each is called, and whether one is already documented are
// all decided on the server.
router.post('/synergy/domains', can('domains:add'), async (req, res, next) => {
  try {
    const { clientId, names } = req.body ?? {};
    // A client this person may not see returns the same 404 as one that
    // does not exist, and the refusal is audited.
    if (await refuse(req, res, clientId, { objectType: 'client' })) return;

    const result = await registrarService.adoptDomains(req, req.user.tenantId, {
      clientId,
      names: Array.isArray(names) ? names : [names],
      access: accessOf(req),
    });
    return res.status(result.counts.created > 0 ? 201 : 200).json(result);
  } catch (err) {
    return next(err);
  }
});

// Write certificates down against the clients their domains say they
// belong to.
//
// No client id in the body, and that is the point rather than an
// omission. A certificate reaches a client through its domain and
// through nothing else, so letting the browser name one would be a way
// to put a client's certificate on another client's page.
router.post('/synergy/certificates', can('domains:add'), async (req, res, next) => {
  try {
    const { names } = req.body ?? {};
    const result = await registrarService.adoptCertificates(req, req.user.tenantId, {
      names: Array.isArray(names) ? names : [names],
      access: accessOf(req),
    });
    return res.status(result.counts.created > 0 ? 201 : 200).json(result);
  } catch (err) {
    return next(err);
  }
});

// Read the registrar again for the domains and certificates already
// written down, and put the facts back on the records.
//
// A POST because it writes here, not because it writes there. Nothing
// goes to Synergy but a read: connectors are read-only by default, and a
// write path into a registrar is a separate decision, separately
// approved, and never a convenience added while building a read.
router.post('/synergy/refresh', can('domains:edit'), async (req, res, next) => {
  try {
    const result = await registrarService.refreshDomains(req, req.user.tenantId, {
      access: accessOf(req),
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
