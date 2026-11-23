// The imports, their schedules, and the record of every run.
//
// One entry per import rather than one global "sync", because clients,
// assets and agents change on different rhythms and read from different
// places. The list is in imports.js.

import express from 'express';

import * as syncRunStore from '../stores/syncRunStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as scheduler from './scheduler.js';
import { INTEGRATIONS, IMPORTS, IMPORTS_BY_KEY, importsFor, connectorFor } from './imports.js';
import { describeNext } from '../domain/syncSchedule.js';
import { requireAdmin } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAdmin);

// Everything one import's screen needs: its schedule, when it would next
// run, whether it is running now, and what it has done.
async function describeImport(tenantId, importRow) {
  const needs = connectorFor(importRow);
  const [{ schedule, version, isDefault }, runs, last, running, connector] = await Promise.all([
    scheduler.getSchedule(tenantId, importRow.scheduleKey),
    syncRunStore.list(tenantId, { kind: importRow.kind, limit: 20 }),
    syncRunStore.lastRun(tenantId, importRow.kind, { trigger: 'schedule' }),
    syncRunStore.isRunning(tenantId, importRow.kind),
    needs ? connectorStore.findForUse(tenantId, needs.kind, needs.provider) : null,
  ]);

  return {
    key: importRow.key,
    name: importRow.name,
    integration: importRow.integration,
    reads: importRow.reads,
    schedule,
    version,
    // Absent is not empty: never configured and configured-to-the-default
    // are different facts.
    isDefault,
    nextRun: describeNext(Date.now(), schedule, last),
    running,
    // An import whose connector is not configured cannot run, and saying so
    // beats a schedule that looks armed.
    connected: Boolean(connector && connector.enabled),
    runs,
    // Never run and run a long time ago are different facts, and neither of
    // them is up to date.
    lastRun: runs[0] ?? null,
  };
}

// The side nav: which integrations are configured, and what each one reads.
router.get('/', async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const configured = await connectorStore.listForDisplay(tenantId);
    const isConfigured = (needs) => configured.some(
      (row) => row.kind === needs.kind && row.provider === needs.provider,
    );

    const integrations = INTEGRATIONS.map((integration) => ({
      key: integration.key,
      name: integration.name,
      purpose: integration.purpose,
      // Three states, kept apart: connected, set up but switched off, and
      // never configured at all.
      connected: isConfigured(integration.connector),
      imports: importsFor(integration.key).map((row) => ({
        key: row.key, name: row.name, reads: row.reads,
      })),
    }));

    await req.audit({
      action: Actions.SYNC_RUNS_READ,
      outcome: 'ok',
      objectType: 'sync_runs',
      detail: { integrations: integrations.length, imports: IMPORTS.length },
    });

    return res.json({ integrations });
  } catch (err) {
    return next(err);
  }
});

router.get('/imports/:key', async (req, res, next) => {
  try {
    const importRow = IMPORTS_BY_KEY.get(req.params.key);
    if (!importRow) return res.status(404).json({ error: 'not an import' });
    return res.json(await describeImport(req.user.tenantId, importRow));
  } catch (err) {
    return next(err);
  }
});

router.put('/imports/:key/schedule', async (req, res, next) => {
  try {
    const importRow = IMPORTS_BY_KEY.get(req.params.key);
    if (!importRow) return res.status(404).json({ error: 'not an import' });

    const saved = await scheduler.saveSchedule(req.user.tenantId, req.body?.schedule, {
      version: req.body?.version ?? null,
      scheduleKey: importRow.scheduleKey,
    });
    await req.audit({
      action: Actions.SYNC_SCHEDULE_CHANGED,
      outcome: 'ok',
      objectType: 'sync_schedule',
      detail: { import: importRow.key, ...saved.schedule },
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
router.post('/imports/:key/run', async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const importRow = IMPORTS_BY_KEY.get(req.params.key);
    if (!importRow) return res.status(404).json({ error: 'not an import' });

    if (await syncRunStore.isRunning(tenantId, importRow.kind)) {
      return res.status(409).json({ error: `${importRow.name} is already running. Wait for it to finish.` });
    }

    const needs = connectorFor(importRow);
    const connector = needs ? await connectorStore.findForUse(tenantId, needs.kind, needs.provider) : null;
    if (!connector || !connector.enabled) {
      return res.status(400).json({ error: `${needs?.provider ?? 'That connector'} is not connected. Add the credentials in Integrations first.` });
    }

    const runRow = await syncRunStore.startManualRun(tenantId, importRow.kind, req.user.id);
    const result = await scheduler.runOne(tenantId, importRow, { runRow, auditor: req });
    return res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
