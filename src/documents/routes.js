// Client documentation. Thin routes: the shaping rules live in
// domain/documents.js, which is pure and tested without a database.

import express from 'express';

import * as documentStore from '../stores/documentStore.js';
import * as documentImageStore from '../stores/documentImageStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as standardStore from '../stores/standardStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';
import { ensureSelf } from '../provisioning/provisionService.js';
import {
  KINDS, STATUSES, summarise, describedness, coverage, fileByDomain,
  bodyForStorage, addSection, removeSection, setSection, describeChange,
  addPrerequisite, removePrerequisite,
  titleForKind, normaliseTags, startingBody, inConvention,
  reviewMonthsFor, reviewDueFrom, normaliseReviewMonths, DEFAULT_REVIEW_MONTHS,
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

// --- how often documentation is read again ------------------------------------
//
// Anybody may read the period, because every document screen has to be
// able to say what the standard is. Only an administrator may change it.

async function tenantReviewMonths(tenantId) {
  const saved = await settingsStore.value(tenantId, settingsStore.Keys.DOCUMENT_REVIEW, null);
  return normaliseReviewMonths(saved?.months) ?? DEFAULT_REVIEW_MONTHS;
}

router.get('/settings/review', async (req, res, next) => {
  try {
    return res.json({
      months: await tenantReviewMonths(req.user.tenantId),
      fallback: DEFAULT_REVIEW_MONTHS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/settings/review', requireAdmin, async (req, res, next) => {
  try {
    const months = normaliseReviewMonths(req.body?.months);
    if (!months) return bad(res, 'a review period is a whole number of months, 1 to 120');
    await settingsStore.put(req.user.tenantId, settingsStore.Keys.DOCUMENT_REVIEW, { months });
    await req.audit({
      action: Actions.DOCUMENT_REVIEW_PERIOD_CHANGED, outcome: 'ok',
      objectType: 'setting', objectId: settingsStore.Keys.DOCUMENT_REVIEW,
      detail: { months },
    });
    return res.json({ months, fallback: DEFAULT_REVIEW_MONTHS });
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
      // A document with no review date is a document nobody rereads, so
      // one is set from the tenant period on the way in rather than
      // left for somebody to remember.
      reviewDue: req.body?.reviewDue
        ?? reviewDueFrom(new Date(), await tenantReviewMonths(req.user.tenantId)),
      reviewMonths: normaliseReviewMonths(req.body?.reviewMonths),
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

// --- images -----------------------------------------------------------------
//
// Glyn, 27/11/2026: "the process to add and paste images etc is
// important." So it is a paste, not a dialog: the browser posts the
// bytes it got from the clipboard and gets back the markup to put at
// the cursor.
//
// The bytes go in Postgres and come back out through this
// application, because an image on a client's runbook is that
// client's documentation and a URL that serves it to anybody holding
// the link is the same leak as a client page with no check on it.
// See migration 043.

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMAGE = 5 * 1024 * 1024;

router.post(
  '/:id/images',
  express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE }),
  async (req, res, next) => {
    try {
      const document = await loadDocument(req, res);
      if (!document) return undefined;

      const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim();
      if (!IMAGE_TYPES.includes(contentType)) {
        return bad(res, 'That is not an image this will hold. PNG, JPEG, GIF or WebP.');
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return bad(res, 'That image arrived empty');
      }

      // The name is the person's, cleaned: it becomes alt text, which
      // is read aloud and is the only description a screenshot has.
      const given = String(req.query.filename ?? '').replace(/[^\w. -]/g, '').trim();
      const filename = given.slice(0, 120) || 'pasted image';

      const image = await documentImageStore.add(req.user.tenantId, {
        documentId: document.id,
        filename,
        contentType,
        bytes: req.body,
        userId: req.user.id,
      });

      await req.audit({
        action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
        objectType: 'document', objectId: document.id, clientId: document.clientId,
        // What was stored and how big, never the bytes.
        detail: { change: 'image added', size: image.size, contentType },
      });

      return res.status(201).json({
        image: { id: image.id, filename: image.filename, size: image.size },
        // The markup to put at the cursor, decided here so the browser
        // never has to know how an image url is shaped.
        markdown: `![${filename}](/api/documents/images/${image.id})`,
      });
    } catch (err) {
      if (err.type === 'entity.too.large') {
        return bad(res, 'That image is over 5 MB. Crop it, or link to it instead.');
      }
      return handle(err, res, next);
    }
  },
);

// Before /:id, which would read "images" as an id.
router.get('/images/:imageId', async (req, res, next) => {
  try {
    const image = await documentImageStore.findBytes(req.user.tenantId, req.params.imageId);
    // An image belonging to a document the user cannot see returns the
    // same 404 as one that does not exist.
    if (!image) return res.status(404).json({ error: 'not found' });
    const document = await documentStore.findById(req.user.tenantId, image.document_id);
    if (!document) return res.status(404).json({ error: 'not found' });

    res.setHeader('Content-Type', image.content_type);
    res.setHeader('Content-Length', String(image.size));
    // Private: it is one client's documentation, and a shared cache
    // holding it is the leak this route exists to prevent.
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', `inline; filename="${image.filename.replace(/"/g, '')}"`);
    return res.end(image.bytes);
  } catch (err) {
    return handle(err, res, next);
  }
});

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

    // What the standard period is and what this document uses are two
    // different numbers, and the screen has to be able to say which it
    // is looking at, so both go out.
    const tenantMonths = await tenantReviewMonths(req.user.tenantId);
    return res.json({
      document,
      state: summarise(document, { systemName: document.systemName }),
      content: describedness(document.body),
      versionCount: history.length,
      review: {
        tenantMonths,
        months: reviewMonthsFor(document, tenantMonths),
        overridden: normaliseReviewMonths(document.reviewMonths) !== null,
      },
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
    // Null is a real instruction here: it puts the document back on
    // whatever Admin says, which is not the same as twelve months.
    if (data.reviewMonths !== undefined) {
      data.reviewMonths = normaliseReviewMonths(data.reviewMonths);
    }
    // "I have just read this." The date it pushes out to is worked out
    // here from the period, never sent by the browser, because a date
    // the client computed is a date the client can get wrong.
    if (req.body?.reviewedNow) {
      const months = reviewMonthsFor(
        { reviewMonths: data.reviewMonths ?? before.reviewMonths },
        await tenantReviewMonths(req.user.tenantId),
      );
      data.reviewDue = reviewDueFrom(new Date(), months);
      delete data.reviewedNow;
    }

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

// --- what you need before you start ------------------------------------------
//
// A list rather than a section. The same save path as a section, so it
// goes through the same optimistic concurrency check and lands in the
// same version history.

router.post('/:id/prerequisites', async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => addPrerequisite(body, req.body?.text));
    return document ? res.status(201).json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/prerequisites/:key', async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => removePrerequisite(body, req.params.key));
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
