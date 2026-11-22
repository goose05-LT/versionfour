// Client documentation. Thin routes: the shaping rules live in
// domain/documents.js, which is pure and tested without a database.

import express from 'express';

import * as documentStore from '../stores/documentStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as standardStore from '../stores/standardStore.js';
import { requireAuth } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';
import {
  SUGGESTED_KINDS, STATUSES, summarise, describedness, coverage, fileByDomain,
  bodyForStorage, addSection, removeSection, setSection, describeChange,
} from '../domain/documents.js';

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

// A document belonging to a client the user cannot see returns the same 404
// as one that does not exist. Hiding is not access control, so this runs on
// every read and not only on the list.
async function loadDocument(req, res) {
  const document = await documentStore.findById(req.user.tenantId, req.params.id);
  if (!document) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  return document;
}

// --- the kinds in use --------------------------------------------------------
//
// Before /:id, or "kinds" is read as an id.

router.get('/kinds', async (req, res, next) => {
  try {
    const inUse = await documentStore.kindsInUse(req.user.tenantId);
    return res.json({ inUse, suggested: SUGGESTED_KINDS, statuses: STATUSES });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- a client's documentation ------------------------------------------------

router.get('/clients/:clientId', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });

    const [documents, domains] = await Promise.all([
      documentStore.listForClient(req.user.tenantId, req.params.clientId, {
        domainId: req.query.domainId ?? null,
        kind: req.query.kind ?? null,
        status: req.query.status ?? null,
        includeSuperseded: req.query.includeSuperseded === 'true',
      }),
      standardStore.listDomains(req.user.tenantId),
    ]);

    const now = new Date();
    const withState = documents.map((document) => ({
      ...document,
      state: summarise(document, { systemName: document.systemName }, now),
    }));

    await req.audit({
      action: Actions.DOCUMENTS_READ, outcome: 'ok',
      objectType: 'client', objectId: client.id, clientId: client.id,
      detail: { count: documents.length },
    });

    return res.json({
      client: { id: client.id, name: client.name },
      documents: withState,
      byDomain: fileByDomain(withState, domains),
      coverage: coverage(documents, now),
      domains,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (!String(req.body?.title ?? '').trim()) return bad(res, 'a document needs a title');

    const document = await documentStore.create(req.user.tenantId, {
      ...req.body,
      clientId: client.id,
      body: req.body.body ? bodyForStorage(req.body.body) : { sections: [] },
      // Anything created through this screen was written by a person. An
      // import sets its own source, and must never claim to be this one.
      source: 'hand',
    }, req.user.id);

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: client.id,
      detail: { change: 'created', kind: document.kind },
    });
    return res.status(201).json({ document });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- one document ------------------------------------------------------------

router.get('/:id', async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    const history = await documentStore.versions(req.user.tenantId, document.id);

    await req.audit({
      action: Actions.DOCUMENT_READ, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { title: document.title, kind: document.kind },
    });

    return res.json({
      document,
      state: summarise(document, { systemName: document.systemName }),
      content: describedness(document.body),
      versionCount: history.length,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');

    const before = await loadDocument(req, res);
    if (!before) return undefined;

    const data = { ...req.body };
    if (data.body) data.body = bodyForStorage(data.body);

    const document = await documentStore.update(
      req.user.tenantId, req.params.id, data, version, req.user.id,
      // What changed, worked out here so the history says something rather
      // than listing twelve identical saves.
      describeChange(before, { ...before, ...data }),
    );

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { change: describeChange(before, document) },
    });
    return res.json({ document });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    await documentStore.softDelete(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: req.params.id, clientId: document.clientId,
      detail: { change: 'deleted', title: document.title },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- sections ----------------------------------------------------------------
//
// Each one is an ordinary edit, so each one writes a version row. A section
// somebody deleted by accident is recoverable for the same reason a title is.

async function saveBody(req, res, nextBody) {
  const { version } = req.body ?? {};
  if (!Number.isInteger(version)) {
    res.status(400).json({ error: 'version is required' });
    return null;
  }
  const before = await loadDocument(req, res);
  if (!before) return null;

  const after = { ...before, body: nextBody(before.body) };
  const document = await documentStore.update(
    req.user.tenantId, req.params.id, { body: after.body }, version, req.user.id,
    describeChange(before, after),
  );
  await req.audit({
    action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
    objectType: 'document', objectId: document.id, clientId: document.clientId,
    detail: { change: describeChange(before, document) },
  });
  return document;
}

router.post('/:id/sections', async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => addSection(body, req.body?.title));
    return document ? res.status(201).json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id/sections/:key', async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => setSection(body, req.params.key, {
      title: req.body?.title,
      text: req.body?.text,
    }));
    return document ? res.json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/sections/:key', async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => removeSection(body, req.params.key));
    return document ? res.json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- history -----------------------------------------------------------------

router.get('/:id/versions', async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    const history = await documentStore.versions(req.user.tenantId, document.id);
    await req.audit({
      action: Actions.DOCUMENT_HISTORY_READ, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { versions: history.length },
    });
    return res.json({ versions: history, current: document.version });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id/versions/:version', async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    const version = await documentStore.findVersion(
      req.user.tenantId, document.id, Number(req.params.version),
    );
    if (!version) return res.status(404).json({ error: 'not found' });

    await req.audit({
      action: Actions.DOCUMENT_HISTORY_READ, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { version: version.version },
    });
    return res.json({ version, changes: describeChange(version, document) });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Putting an old version back is an ordinary edit, which is the point: it
// writes a version row of its own, so going back is as visible as the change
// that caused it.
router.post('/:id/versions/:version/restore', async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const before = await loadDocument(req, res);
    if (!before) return undefined;

    const old = await documentStore.findVersion(
      req.user.tenantId, before.id, Number(req.params.version),
    );
    if (!old) return res.status(404).json({ error: 'not found' });

    const document = await documentStore.update(
      req.user.tenantId, before.id,
      {
        title: old.title, kind: old.kind, summary: old.summary,
        body: bodyForStorage(old.body), domainId: old.domainId, siteId: old.siteId,
      },
      version, req.user.id,
      `Put back version ${old.version}`,
    );

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { change: 'restored', from: old.version },
    });
    return res.json({ document });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
