// Hosting: what Lindentech's own cPanel & WHM server holds, joined to
// what we document.
//
// Administrators only, and that is a decision rather than an oversight,
// the same one the registrar screen makes. Entitlement narrows the assets
// a person sees, but it cannot narrow the server's side: WHM's account
// list is flat, so a technician who may see three clients would be shown
// every account on the box with the other clients' marked "nobody has
// documented this". The list of websites an MSP hosts is a client list.
// Until there is a per-client view of this, the whole-server view is an
// administrator's screen.

import express from 'express';

import * as hostingService from './hostingService.js';
import { requireAuth, can } from '../auth/guards.js';
import { accessOf } from '../auth/entitlement.js';

const router = express.Router();

router.use(requireAuth);

// Served from the snapshot. The join against what we document is redone
// every time, because that side changes the moment somebody writes a
// domain down; only the server's own answer is held.
router.get('/whm/preview', can('domains:view'), async (req, res, next) => {
  try {
    const result = await hostingService.preview(req, req.user.tenantId, {
      access: accessOf(req),
    });
    // 200 even when the server could not be reached, because the join is
    // still a true and useful answer about what we document. `reached`
    // says which, and the screen reads it.
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Ask the server again, now.
//
// A POST, and a route of its own rather than ?fresh=1 on the GET, because
// this is the one thing on the screen that reaches out to the server, and
// it parses every zone file on it. A read that costs that should be
// something a person chose, visible in the audit log as its own act, and
// never something a refresh of the browser does forty times a day.
router.post('/whm/read-again', can('domains:edit'), async (req, res, next) => {
  try {
    const result = await hostingService.preview(req, req.user.tenantId, {
      access: accessOf(req),
      refresh: true,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Put what the server knows onto the domain records.
//
// Only ever `whm` fields. The registrar's expiry and EasyDMARC's posture
// on the same records are untouched, and so is anything a person typed:
// a hand-written value still wins on screen and raises a conflict rather
// than being overwritten.
router.post('/whm/refresh', can('domains:edit'), async (req, res, next) => {
  try {
    const result = await hostingService.refreshDomains(req, req.user.tenantId, {
      access: accessOf(req),
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
