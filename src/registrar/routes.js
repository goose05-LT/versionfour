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
import { requireAdmin } from '../auth/guards.js';
import { accessOf } from '../auth/entitlement.js';

const router = express.Router();

router.use(requireAdmin);

// Read only, and nothing is created from it. The import is a separate
// decision and will be a separate route.
router.get('/synergy/preview', async (req, res, next) => {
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

export default router;
