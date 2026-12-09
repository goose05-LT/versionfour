// A client's own people. Thin routes.
//
// Reads are recorded, like every other read of client data. In a
// documentation platform the interesting event is somebody looking, and a
// contact list is somebody looking at people.

import express from 'express';

import * as contactStore from '../stores/contactStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import { contactUrl } from '../domain/haloLinks.js';
import * as importService from './contactImportService.js';
import { requireAuth, can } from '../auth/guards.js';
import { refuse } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

function bad(res, message) {
  return res.status(400).json({ error: message });
}

// --- the import -------------------------------------------------------------
//
// Declared before /:id so a path segment is never mistaken for an id.

router.get('/import/filter', can('contacts:setup'), async (req, res, next) => {
  try {
    return res.json(await importService.getFilter(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/import/filter', can('contacts:setup'), async (req, res, next) => {
  try {
    const saved = await importService.saveFilter(req.user.tenantId, req.body?.filter, {
      version: req.body?.version ?? null,
    });
    await req.audit({
      action: Actions.CONTACT_IMPORT_PREVIEW, outcome: 'ok',
      objectType: 'contact_import', detail: { change: 'filter saved', ...saved.filter },
    });
    return res.json(saved);
  } catch (err) {
    return handle(err, res, next);
  }
});

// Nothing is written. Applying goes through /api/sync/imports/contacts/run,
// so a manual run and a scheduled one are recorded the same way.
router.post('/import/preview', can('contacts:setup'), async (req, res, next) => {
  try {
    return res.json(await importService.preview(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- a client's contacts ------------------------------------------------------

router.get('/clients/:clientId', can('contacts:view'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const [contacts, halo] = await Promise.all([
      contactStore.listForClient(req.user.tenantId, req.params.clientId),
      connectorStore.findForDisplay(req.user.tenantId, 'psa', 'halo').catch(() => null),
    ]);

    // The link back to Halo is built here, from the address this tenant
    // configured, so the browser never needs to know how a Halo URL is
    // shaped and never sees the connector config to find out. Only the
    // url is read; the secret is masked in that record anyway.
    const haloBase = halo?.config?.url ?? null;

    await req.audit({
      action: Actions.CONTACTS_READ, outcome: 'ok',
      objectType: 'client', objectId: client.id, clientId: client.id,
      detail: { returned: contacts.length },
    });
    return res.json({
      contacts: contacts.map((contact) => ({
        ...contact,
        haloUrl: contactUrl(haloBase, contact.haloId),
      })),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId', can('contacts:add'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const name = String(req.body?.name ?? '').trim();
    if (!name) return bad(res, 'a contact needs a name');

    // Typed here, so it is hand written and the import will never see it.
    // Never trust a computed value from the client: the source is set
    // on the server and a halo id cannot be claimed.
    const contact = await contactStore.create(req.user.tenantId, {
      clientId: client.id,
      siteId: req.body?.siteId || null,
      name,
      jobTitle: req.body?.jobTitle ?? null,
      email: req.body?.email ?? null,
      phone: req.body?.phone ?? null,
      mobile: req.body?.mobile ?? null,
      isKeyContact: req.body?.isKeyContact === true,
      notes: req.body?.notes ?? null,
      source: 'hand',
    });

    await req.audit({
      action: Actions.CONTACT_CHANGED, outcome: 'ok',
      objectType: 'client_contact', objectId: contact.id, clientId: client.id,
      detail: { change: 'created by hand', name },
    });
    return res.status(201).json({ contact });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('contacts:edit'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return bad(res, 'version is required');

    // Read before the write, so the refusal happens before the change
    // rather than after it.
    const before = await contactStore.findById(req.user.tenantId, req.params.id);
    if (!before) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, before.clientId,
      { objectType: 'client_contact', objectId: before.id })) return undefined;

    const contact = await contactStore.update(req.user.tenantId, req.params.id, version, req.body ?? {});
    await req.audit({
      action: Actions.CONTACT_CHANGED, outcome: 'ok',
      objectType: 'client_contact', objectId: contact.id, clientId: contact.clientId,
      detail: { change: 'edited' },
    });
    return res.json({ contact });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Nothing is hard deleted. A contact from Halo will come back on the next
// import, and the screen says so before anybody presses it.
router.delete('/:id', can('contacts:delete'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.query.version, 10);
    if (!Number.isFinite(version)) return bad(res, 'version is required');
    const current = await contactStore.findById(req.user.tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, current.clientId,
      { objectType: 'client_contact', objectId: current.id })) return undefined;

    await contactStore.softDelete(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.CONTACT_CHANGED, outcome: 'ok',
      objectType: 'client_contact', objectId: req.params.id, clientId: current.clientId,
      detail: { change: 'deleted', name: current.name, source: current.source },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
