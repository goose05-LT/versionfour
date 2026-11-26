// Client documentation. Thin routes: the shaping rules live in
// domain/documents.js, which is pure and tested without a database.

import express from 'express';

import * as documentStore from '../stores/documentStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as standardStore from '../stores/standardStore.js';
import { requireAuth } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';
import { ensureSelf } from '../provisioning/provisionService.js';
import {
  KINDS, STATUSES, summarise, describedness, coverage, fileByDomain,
  bodyForStorage, addSection, removeSection, setSection, describeChange,
  titleForKind, normaliseTags, startingBody, inConvention,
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
    const [inUse, tags] = await Promise.all([
      documentStore.kindsInUse(req.user.tenantId),
      documentStore.tagsInUse(req.user.tenantId),
    ]);
    // KINDS is what a new document may be. inUse is what this tenant
    // already has, which includes the kinds that existed before the
    // convention and are deliberately not renamed.
    return res.json({ kinds: KINDS, inUse, tags, statuses: STATUSES });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- documents that apply everywhere ----------------------------------------
//
// Glyn, 26/11/2026: "How do people find universal how to guides versus
// specific to that customer? That is the key piece there on how to best
// seperate."
//
// They are their own list here, they appear in a group of their own on
// every client's documentation, and they are counted in nobody's
// coverage. The clients row they hang off is our own company, so the
// access rule still has exactly one client to check.
//
// Before /:id, or "universal" is read as an id.

router.get('/universal', async (req, res, next) => {
  try {
    const [documents, domains] = await Promise.all([
      documentStore.listUniversal(req.user.tenantId, {
        domainId: req.query.domainId ?? null,
        kind: req.query.kind ?? null,
        tag: req.query.tag ?? null,
        status: req.query.status ?? null,
        includeSuperseded: req.query.includeSuperseded === 'true',
      }),
      standardStore.listDomains(req.user.tenantId),
    ]);

    await req.audit({
      action: Actions.DOCUMENT_READ, outcome: 'ok', objectType: 'documents',
      detail: { scope: 'universal', returned: documents.length },
    });

    const shaped = documents.map((d) => ({
      ...d,
      state: summarise(d, { systemName: d.systemName }),
      content: describedness(d.body),
      inConvention: inConvention(d),
    }));
    return res.json({
      documents: shaped,
      domains,
      byDomain: fileByDomain(shaped, domains),
      coverage: coverage(shaped),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/universal', async (req, res, next) => {
  try {
    const kind = req.body?.kind ?? KINDS[0].key;
    const named = titleForKind(kind, req.body?.title);
    if (!named.ok) return bad(res, named.error);

    // Owned by our own company, because every document belongs to
    // exactly one client and that is what access is checked against.
    // Which row that is does not appear on any screen.
    const self = await ensureSelf(req.user.tenantId);

    const document = await documentStore.create(req.user.tenantId, {
      ...req.body,
      clientId: self.id,
      scope: 'universal',
      kind,
      title: named.title,
      tags: normaliseTags(req.body?.tags),
      body: req.body?.body ? bodyForStorage(req.body.body) : startingBody(kind),
      source: 'hand',
    }, req.user.id);

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: self.id,
      detail: { change: 'created', kind: document.kind, scope: 'universal' },
    });
    return res.status(201).json({ document });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- a client's documentation ------------------------------------------------

router.get('/clients/:clientId', async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });

    const [documents, universal, domains] = await Promise.all([
      documentStore.listForClient(req.user.tenantId, req.params.clientId, {
        domainId: req.query.domainId ?? null,
        kind: req.query.kind ?? null,
        status: req.query.status ?? null,
        includeSuperseded: req.query.includeSuperseded === 'true',
      }),
      // Sent with them rather than fetched separately, because the
      // screen has to draw the two groups together and a second call
      // means a moment where one is there and the other is not.
      documentStore.listUniversal(req.user.tenantId, {
        domainId: req.query.domainId ?? null,
        kind: req.query.kind ?? null,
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

    const universalWithState = universal.map((document) => ({
      ...document,
      state: summarise(document, { systemName: document.systemName }, now),
    }));

    return res.json({
      client: { id: client.id, name: client.name },
      documents: withState,
      byDomain: fileByDomain(withState, domains),
      // Counted from this client's own documents only. A client with
      // 38 universal guides and nothing written about them has nothing
      // written about them.
      coverage: coverage(documents, now),
      universal: universalWithState,
      universalByDomain: fileByDomain(universalWithState, domains),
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
    const kind = req.body?.kind ?? KINDS[0].key;
    const named = titleForKind(kind, req.body?.title);
    if (!named.ok) return bad(res, named.error);

    const document = await documentStore.create(req.user.tenantId, {
      ...req.body,
      clientId: client.id,
      // Written about this client. Universal ones have their own route,
      // because which it is must be a decision somebody made rather
      // than a field they could leave on the wrong value.
      scope: 'client',
      kind,
      title: named.title,
      tags: normaliseTags(req.body?.tags),
      // Headings, not a blank page. A blank page is where documentation
      // goes to not get written.
      body: req.body.body ? bodyForStorage(req.body.body) : startingBody(kind),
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
    if (data.tags !== undefined) data.tags = normaliseTags(data.tags);

    // The convention holds on a rename and on a change of kind, which
    // is the moment a "How to" becomes a reference and keeps the wrong
    // name. Checked against what the document will be, not what it was.
    if (data.title !== undefined || data.kind !== undefined) {
      const named = titleForKind(data.kind ?? before.kind, data.title ?? before.title);
      if (!named.ok) return bad(res, named.error);
      data.title = named.title;
    }
    // Scope is not editable here. A client document that became
    // universal would silently start appearing on every client, and a
    // universal one that became a client's would vanish from 64 others.
    delete data.scope;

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
        // The tags are part of what it said. Restoring without them
        // would put the words back and quietly lose the filing.
        tags: old.tags ?? [],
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
