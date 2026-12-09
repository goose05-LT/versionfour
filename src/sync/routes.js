// The imports, their schedules, and the record of every run.
//
// One entry per import rather than one global "sync", because clients,
// assets and agents change on different rhythms and read from different
// places. The list is in imports.js.

import express from 'express';

import * as syncRunStore from '../stores/syncRunStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as scheduler from './scheduler.js';
import { INTEGRATIONS, IMPORTS, IMPORTS_BY_KEY, importsFor, connectorFor, enabledKey } from './imports.js';
import * as settingsStore from '../stores/settingsStore.js';
import { readiness, enabledImports, describeSetup } from '../domain/importReadiness.js';
import { describeNext } from '../domain/syncSchedule.js';
import { requireAuth, can } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

// Has this import's own configuration been saved? One row per import,
// looked up by the key that import's service uses, so there is no second
// list of filter keys to keep in step.
const FILTER_KEYS = Object.freeze({
  clients: 'client_import_filter',
  contacts: 'contact_import_filter',
  assets: 'asset_import_filter',
});

async function filterSaved(tenantId, importKey) {
  const key = FILTER_KEYS[importKey];
  if (!key) return true;
  return Boolean(await settingsStore.get(tenantId, key));
}

// Everything one import's screen needs: whether it is turned on, whether
// it has been configured, its schedule, when it would next run, whether
// it is running now, and what it has done.
async function describeImport(tenantId, importRow) {
  const needs = connectorFor(importRow);
  const [
    { schedule, version, isDefault }, runs, last, running, connector, chosen, saved,
  ] = await Promise.all([
    scheduler.getSchedule(tenantId, importRow.scheduleKey),
    syncRunStore.list(tenantId, { kind: importRow.kind, limit: 20 }),
    syncRunStore.lastRun(tenantId, importRow.kind, { trigger: 'schedule' }),
    syncRunStore.isRunning(tenantId, importRow.kind),
    needs ? connectorStore.findForUse(tenantId, needs.kind, needs.provider) : null,
    settingsStore.value(tenantId, enabledKey(importRow.integration), null),
    filterSaved(tenantId, importRow.key),
  ]);

  const { enabled } = enabledImports(chosen, importsFor(importRow.integration));
  const state = readiness(importRow.key, {
    enabled: enabled.has(importRow.key),
    filterSaved: saved,
    // Having run once is evidence somebody looked at the numbers.
    hasRun: runs.some((run) => run.outcome === 'ok'),
  });

  return {
    key: importRow.key,
    name: importRow.name,
    integration: importRow.integration,
    reads: importRow.reads,
    // Turned on, configured, and whether it can run. Three facts, not one.
    ...state,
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
router.get('/', can('integrations:view'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const configured = await connectorStore.listForDisplay(tenantId);
    const isConfigured = (needs) => configured.some(
      (row) => row.kind === needs.kind && row.provider === needs.provider,
    );

    const integrations = await Promise.all(INTEGRATIONS.map(async (integration) => {
      const available = importsFor(integration.key);
      const chosen = await settingsStore.value(tenantId, enabledKey(integration.key), null);
      const { enabled, asked } = enabledImports(chosen, available);

      return {
        key: integration.key,
        name: integration.name,
        purpose: integration.purpose,
        // What kind of system it is, so the screen can group them, and
        // whether it has joining and mapping of its own to draw.
        category: integration.category ?? null,
        joins: integration.joins === true,
        // Three states, kept apart: connected, set up but switched off,
        // and never configured at all.
        connected: isConfigured(integration.connector),
        // Never asked is not the same as said no to everything.
        asked,
        setup: describeSetup({ asked, enabled: enabled.size, total: available.length }),
        imports: available.map((row) => ({
          key: row.key,
          name: row.name,
          reads: row.reads,
          enabled: enabled.has(row.key),
        })),
      };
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

// What to import from one integration. Chosen when the integration is set
// up, because credentials and what to read are two different decisions and
// squashing them into one form is how somebody ends up importing 29,878
// contacts they never asked for.
router.put('/integrations/:key/imports', can('integrations:setup'), async (req, res, next) => {
  try {
    const integration = INTEGRATIONS.find((row) => row.key === req.params.key);
    if (!integration) return res.status(404).json({ error: 'not an integration' });

    const available = importsFor(integration.key);
    const body = req.body?.imports ?? {};
    // Never trust a computed value from the client: only the keys this
    // integration actually has are stored, whatever was sent.
    const chosen = Object.fromEntries(
      available.map((row) => [row.key, body[row.key] === true]),
    );

    await settingsStore.put(req.user.tenantId, enabledKey(integration.key), chosen);
    await req.audit({
      action: Actions.SYNC_SCHEDULE_CHANGED,
      outcome: 'ok',
      objectType: 'integration',
      objectId: integration.key,
      detail: { change: 'what to import', ...chosen },
    });
    return res.json({ imports: chosen });
  } catch (err) {
    return next(err);
  }
});

router.get('/imports/:key', can('integrations:view'), async (req, res, next) => {
  try {
    const importRow = IMPORTS_BY_KEY.get(req.params.key);
    if (!importRow) return res.status(404).json({ error: 'not an import' });
    return res.json(await describeImport(req.user.tenantId, importRow));
  } catch (err) {
    return next(err);
  }
});

router.put('/imports/:key/schedule', can('integrations:edit'), async (req, res, next) => {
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
router.post('/imports/:key/run', can('integrations:edit'), async (req, res, next) => {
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

    // Turned on, and configured. The browser hides the button for both of
    // these, and the server refuses anyway: never trust a computed value
    // from the client.
    const described = await describeImport(tenantId, importRow);
    if (!described.canRun) {
      return res.status(400).json({
        error: described.blockedBecause === 'notEnabled'
          ? `${importRow.name} is not turned on for this integration. Integrations is where that is chosen.`
          : `${importRow.name} has to be set up before its first run: ${described.outstanding.map((o) => o.label.toLowerCase()).join(', ')}.`,
      });
    }

    const runRow = await syncRunStore.startManualRun(tenantId, importRow.kind, req.user.id);
    const result = await scheduler.runOne(tenantId, importRow, { runRow, auditor: req });
    return res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
