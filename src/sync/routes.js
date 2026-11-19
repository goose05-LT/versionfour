// The schedule, and the record of every run.

import express from 'express';

import * as syncRunStore from '../stores/syncRunStore.js';
import * as scheduler from './scheduler.js';
import { describeNext } from '../domain/syncSchedule.js';
import { requireAdmin } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAdmin);

router.get('/', async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const [{ schedule, version, isDefault }, runs, last] = await Promise.all([
      scheduler.getSchedule(tenantId),
      syncRunStore.list(tenantId, { kind: scheduler.KIND, limit: 30 }),
      syncRunStore.lastRun(tenantId, scheduler.KIND, { trigger: 'schedule' }),
    ]);

    await req.audit({
      action: Actions.SYNC_RUNS_READ,
      outcome: 'ok',
      objectType: 'sync_runs',
      detail: { returned: runs.length },
    });

    return res.json({
      schedule,
      version,
      // Absent is not empty: never configured and configured-to-the-default
      // are different facts.
      isDefault,
      nextRun: describeNext(Date.now(), schedule, last),
      running: await syncRunStore.isRunning(tenantId, scheduler.KIND),
      runs,
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/schedule', async (req, res, next) => {
  try {
    const saved = await scheduler.saveSchedule(req.user.tenantId, req.body?.schedule, {
      version: req.body?.version ?? null,
    });
    await req.audit({
      action: Actions.SYNC_SCHEDULE_CHANGED,
      outcome: 'ok',
      objectType: 'sync_schedule',
      detail: saved.schedule,
    });
    return res.json({ ...saved, nextRun: describeNext(Date.now(), saved.schedule) });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    return next(err);
  }
});

// A manual run, recorded the same way a scheduled one is. It is never
// blocked by the day's claim: somebody pressing the button is not what the
// once-per-day rule protects against.
router.post('/run', async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    if (await syncRunStore.isRunning(tenantId, scheduler.KIND)) {
      return res.status(409).json({ error: 'A sync is already running. Wait for it to finish.' });
    }

    const runRow = await syncRunStore.startManualRun(tenantId, scheduler.KIND, req.user.id);
    const result = await scheduler.runImport(tenantId, { runRow, auditor: req });

    return res.status(result.ok ? 200 : 502).json({
      runId: runRow.id,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
