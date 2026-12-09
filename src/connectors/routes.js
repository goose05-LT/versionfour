// Connector settings. Administrators only, and the secret never comes back.

import express from 'express';

import * as connectorStore from '../stores/connectorStore.js';
import { CATALOGUE, catalogueFor } from './index.js';
import { testConnector } from './connectorTestService.js';
import { provisionForSource } from '../provisioning/provisionService.js';
import { requireAuth, can } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

router.get('/', can('integrations:view'), async (req, res, next) => {
  try {
    const saved = await connectorStore.listForDisplay(req.user.tenantId);
    await req.audit({
      action: Actions.CONNECTOR_READ,
      outcome: 'ok',
      objectType: 'connectors',
      detail: { configured: saved.length },
    });
    // The catalogue drives the form; saved carries the values, masked.
    return res.json({
      catalogue: CATALOGUE,
      saved: saved.map((row) => ({
        kind: row.kind,
        provider: row.provider,
        config: row.config,
        enabled: row.enabled,
        version: row.version,
        lastTestedAt: row.lastTestedAt,
        lastTestOk: row.lastTestOk,
        lastTestDetail: row.lastTestDetail,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/:provider', can('integrations:setup'), async (req, res, next) => {
  try {
    const entry = catalogueFor(req.params.provider);
    if (!entry) return res.status(404).json({ error: 'not found' });
    if (!entry.available) {
      return res.status(400).json({
        error: `${entry.label} is not built yet. It is planned for ${entry.phase}.`,
      });
    }

    const config = {};
    for (const field of entry.fields) {
      const value = req.body?.config?.[field.key];
      if (value === undefined) continue;
      config[field.key] = typeof value === 'string' ? value.trim() : value;
    }

    const saved = await connectorStore.upsert(req.user.tenantId, {
      kind: entry.kind,
      provider: entry.provider,
      config,
      enabled: req.body?.enabled !== false,
      version: req.body?.version ?? null,
    });

    // What this integration brings with it. Glyn's ask: connect
    // NinjaRMM and the knowledge for running it is already here.
    //
    // Deliberately not fatal. A catalogue item that will not apply is
    // not a reason to refuse somebody their credentials, and the next
    // run picks it up.
    let broughtIn = 0;
    try {
      const { applied } = await provisionForSource(req.user.tenantId, entry.provider, { log: console });
      broughtIn = applied;
    } catch (err) {
      console.warn(`[provision] nothing brought in for ${entry.provider}: ${err.message}`);
    }

    await req.audit({
      action: Actions.CONNECTOR_SAVED,
      outcome: 'ok',
      objectType: 'connector',
      objectId: entry.provider,
      // Which keys were set, never their values.
      detail: { fieldsSet: Object.keys(config), enabled: saved.enabled, broughtIn },
    });

    return res.json({
      provider: saved.provider,
      enabled: saved.enabled,
      version: saved.version,
    });
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    return next(err);
  }
});

// Any connector the catalogue says is available. Not a list of provider
// names here: see connectorTestService.js for what that cost.
router.post('/:provider/test', can('integrations:view'), async (req, res, next) => {
  try {
    const result = await testConnector(req, req.user.tenantId, req.params.provider);
    if (!result) return res.status(404).json({ error: 'not found' });
    return res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
