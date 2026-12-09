// What the catalogue holds, and bringing it in.
//
// Administrators only, and reading is separate from applying on
// purpose: a screen that offers to furnish a tenant has to be able to
// say what it is about to do before it does it.

import express from 'express';

import { provision, survey } from './provisionService.js';
import { requireAuth, can } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

router.get('/', can('platform:view'), async (req, res, next) => {
  try {
    const result = await survey(req.user.tenantId);
    await req.audit({
      action: Actions.CATALOGUE_READ,
      outcome: 'ok',
      objectType: 'catalogue',
      detail: { here: result.here, toApply: result.toApply.length, waiting: result.waiting.length },
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/apply', can('platform:add'), async (req, res, next) => {
  try {
    const detail = await provision(req.user.tenantId, { log: console });
    await req.audit({
      action: Actions.CATALOGUE_APPLIED,
      outcome: 'ok',
      objectType: 'catalogue',
      // What happened, not what was in it. A catalogue item is not a
      // secret, but a line per item in the audit log is noise that
      // makes the lines that matter harder to find.
      detail,
    });
    return res.json(detail);
  } catch (err) {
    return next(err);
  }
});

export default router;
