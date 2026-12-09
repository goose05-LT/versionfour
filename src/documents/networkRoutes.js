// Network information. Thin routes: the validation and the conflict rules
// live in domain/networks.js, which is pure and tested without a database.

import express from 'express';

import * as networkStore from '../stores/networkStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import { requireAuth, can } from '../auth/guards.js';
import { refuse } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';
import { KINDS, validate, describe, conflicts, coverage, groupBySite } from '../domain/networks.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

router.get('/kinds', can('networks:view'), (req, res) => res.json({ kinds: KINDS }));

router.get('/clients/:clientId', can('networks:view'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const [networks, sites] = await Promise.all([
      networkStore.listForClient(req.user.tenantId, req.params.clientId, {
        siteId: req.query.siteId ?? null,
        kind: req.query.kind ?? null,
      }),
      siteStore.listForClient(req.user.tenantId, req.params.clientId),
    ]);

    const now = new Date();
    const withState = networks.map((network) => ({
      ...network,
      state: describe(network, { systemName: network.systemName }, now),
    }));

    await req.audit({
      action: Actions.NETWORKS_READ, outcome: 'ok',
      objectType: 'client', objectId: client.id, clientId: client.id,
      detail: { count: networks.length },
    });

    return res.json({
      client: { id: client.id, name: client.name },
      networks: withState,
      bySite: groupBySite(withState, sites),
      // Documentation errors, not network errors. VersionFour reports what
      // Lindentech has written down; it does not claim to know the wire.
      conflicts: conflicts(networks),
      coverage: coverage(networks, now),
      sites,
      kinds: KINDS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId', can('networks:add'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    validate(req.body ?? {});
    const network = await networkStore.create(req.user.tenantId, {
      ...req.body,
      clientId: client.id,
      // Typed by a person. An import sets its own source and never claims
      // to be this one.
      source: 'hand',
    }, req.user.id);

    await req.audit({
      action: Actions.NETWORK_CHANGED, outcome: 'ok',
      objectType: 'network', objectId: network.id, clientId: client.id,
      detail: { change: 'created', kind: network.kind },
    });
    return res.status(201).json({ network });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('networks:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return res.status(400).json({ error: 'version is required' });

    const current = await networkStore.findById(req.user.tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, current.clientId,
      { objectType: 'network', objectId: current.id })) return undefined;

    validate({ ...current, ...req.body });
    const network = await networkStore.update(
      req.user.tenantId, req.params.id, req.body, version, req.user.id,
    );

    await req.audit({
      action: Actions.NETWORK_CHANGED, outcome: 'ok',
      objectType: 'network', objectId: network.id, clientId: network.clientId,
      detail: { change: 'updated' },
    });
    return res.json({ network });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', can('networks:delete'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return res.status(400).json({ error: 'version is required' });

    const current = await networkStore.findById(req.user.tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, current.clientId,
      { objectType: 'network', objectId: current.id })) return undefined;

    await networkStore.softDelete(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.NETWORK_CHANGED, outcome: 'ok',
      objectType: 'network', objectId: req.params.id, clientId: current.clientId,
      detail: { change: 'deleted', name: current.name },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
