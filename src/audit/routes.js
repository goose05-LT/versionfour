// Reading the audit log is itself an audited read. That is not a joke: the
// log is the most sensitive screen in phase 1, because it records who looked
// at what.

import express from 'express';

import * as auditStore from '../stores/auditStore.js';
import { requireAdmin } from '../auth/guards.js';
import { Actions } from './auditService.js';

const router = express.Router();

router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const filters = {
      limit: Number.parseInt(req.query.limit ?? '100', 10),
      before: req.query.before ? Number.parseInt(req.query.before, 10) : null,
      action: req.query.action || null,
      outcome: req.query.outcome || null,
      actorUserId: req.query.actorUserId || null,
    };
    const entries = await auditStore.list(req.user.tenantId, filters);

    await req.audit({
      action: Actions.AUDIT_READ,
      outcome: 'ok',
      objectType: 'audit_log',
      detail: { returned: entries.length, filters },
    });

    return res.json({
      entries,
      // Keyset cursor. Null means this was the last page.
      nextBefore: entries.length > 0 ? entries[entries.length - 1].id : null,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
