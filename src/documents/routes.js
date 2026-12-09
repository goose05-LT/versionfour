// Client documentation. Thin routes: the shaping rules live in
// domain/documents.js, which is pure and tested without a database.

import express from 'express';

import * as documentStore from '../stores/documentStore.js';
import * as documentImageStore from '../stores/documentImageStore.js';
import * as documentAttachmentStore from '../stores/documentAttachmentStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as standardStore from '../stores/standardStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import * as documentReviewStore from '../stores/documentReviewStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import { requireAuth, can, holds } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';
import { visibleRows } from '../domain/entitlement.js';
import { Actions } from '../audit/auditService.js';
import { ensureSelf } from '../provisioning/provisionService.js';
import {
  KINDS, STATUSES, summarise, describedness, coverage, fileByDomain,
  bodyForStorage, addSection, removeSection, setSection, describeChange,
  addPrerequisite, removePrerequisite, setMinutes, minutesInWords,
  titleForKind, normaliseTags, startingBody, inConvention,
  reviewMonthsFor, reviewDueFrom, normaliseReviewMonths, DEFAULT_REVIEW_MONTHS,
  planReview, reviewVerdict, reviewIsStale, universalSummary,
  REVIEW_OUTCOMES, RETIRE_REASONS,
} from '../domain/documents.js';
import {
  checkUpload, contentDisposition, allowedInWords,
  ATTACHMENT_EXTENSIONS, MAX_ATTACHMENT,
} from '../domain/attachments.js';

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
// Every /:id route goes through here, which is why the entitlement
// check is here and not written out eleven times. A document belonging
// to a client the person cannot see returns the same 404 as one that
// does not exist, and the attempt is recorded, because the 404 means
// nothing else in the system will ever mention it.
async function loadDocument(req, res) {
  const document = await documentStore.findById(req.user.tenantId, req.params.id);
  if (!document) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  if (await refuse(req, res, document.clientId,
    { objectType: 'document', objectId: document.id })) return null;
  return document;
}

// Reading "this client does that differently" off a request body.
//
// Three things have to be true and none of them is checked by the
// foreign key: the target exists, it belongs to this tenant, and it is
// a universal document. A client document standing in for another
// client's document would be nonsense drawn on two screens.
//
// Returns undefined when the caller said nothing about it, which is
// how the store tells "leave it alone" from "clear it".
async function insteadOf(tenantId, body, { clientId, selfId = null } = {}) {
  if (!body || body.insteadOfId === undefined) return undefined;
  if (body.insteadOfId === null || body.insteadOfId === '') {
    return { insteadOfId: null, insteadOfTitle: null };
  }
  const target = await documentStore.isUniversal(tenantId, body.insteadOfId);
  // One message for a uuid that is somebody else's and for one that is
  // nothing at all, so the refusal does not sort guesses into real and
  // not real.
  if (!target) return { error: 'that is not a document that applies everywhere' };

  // One answer per client per universal document. The unique index says
  // the same thing and says it as a constraint name, which is not a
  // sentence anybody should be shown.
  const taken = (await documentStore.exceptionsForClient(tenantId, clientId)).get(body.insteadOfId);
  if (taken && taken.id !== selfId) {
    return {
      conflict: `"${taken.title}" is already what this client does instead of that one. Two answers to one question is worse than none, so take that one off first.`,
    };
  }

  return { insteadOfId: body.insteadOfId, insteadOfTitle: target.title };
}

// --- the kinds in use --------------------------------------------------------
//
// Before /:id, or "kinds" is read as an id.

router.get('/kinds', can('documents:view'), async (req, res, next) => {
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

router.get('/universal', can('documents:view'), async (req, res, next) => {
  try {
    const [documents, domains, exceptions] = await Promise.all([
      documentStore.listUniversal(req.user.tenantId, {
        domainId: req.query.domainId ?? null,
        kind: req.query.kind ?? null,
        tag: req.query.tag ?? null,
        status: req.query.status ?? null,
        includeSuperseded: req.query.includeSuperseded === 'true',
      }),
      standardStore.listDomains(req.user.tenantId),
      // How many clients do not do it this way. Sent with the list
      // because somebody about to open and edit one of these should
      // see that before they open it, not after they have changed it.
      documentStore.exceptionCounts(req.user.tenantId),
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
      exceptionCount: exceptions.get(d.id) ?? 0,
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

router.post('/universal', can('documents:add'), async (req, res, next) => {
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

router.get('/clients/:clientId', can('documents:view'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const [documents, universal, domains, exceptions] = await Promise.all([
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
      // Which of those universal documents this client has an answer of
      // their own for. Without it the guide sits on their page looking
      // like it applies, and at 2am somebody follows it.
      documentStore.exceptionsForClient(req.user.tenantId, req.params.clientId),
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

    // A count and the departures, not forty documents written about
    // nobody in particular. See universalSummary for why, and for why
    // the exceptions are the one part that stays.
    //
    // This also stops a client page fetching the whole universal
    // library to draw a list it then collapses. Knowledge is where
    // that list belongs and it has its own endpoint.
    const universalWithState = universalSummary(universal, exceptions);

    return res.json({
      client: { id: client.id, name: client.name },
      documents: withState,
      byDomain: fileByDomain(withState, domains),
      // Counted from this client's own documents only. A client with
      // 38 universal guides and nothing written about them has nothing
      // written about them.
      coverage: coverage(documents, now),
      universal: universalWithState,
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

async function reviewSettings(tenantId) {
  const saved = await settingsStore.value(tenantId, settingsStore.Keys.DOCUMENT_REVIEW, null);
  const roleIds = Array.isArray(saved?.roleIds)
    ? saved.roleIds.filter((id) => typeof id === 'string')
    : [];
  return {
    months: normaliseReviewMonths(saved?.months) ?? DEFAULT_REVIEW_MONTHS,
    roleIds,
  };
}

async function tenantReviewMonths(tenantId) {
  return (await reviewSettings(tenantId)).months;
}

// Who may say a document is still right.
//
// Whoever may set the review rules up always may, because somebody has
// to be able to on the morning the reviewer leaves. Beyond that it is the
// roles Admin has
// named, from the tenant's own list, rather than a role key hard coded
// here: which jobs exist at Lindentech is Lindentech's to type.
//
// No roles named means administrators only. That is a real answer, not an
// empty one, and the Admin screen says so rather than leaving it blank.
async function mayReview(tenantId, user) {
  if (!user) return false;
  if (holds(user, 'documents:setup')) return true;
  const { roleIds } = await reviewSettings(tenantId);
  if (!roleIds.length) return false;
  const held = await accountabilityStore.listRoleHolders(tenantId, { userId: user.id });
  return held.some((h) => roleIds.includes(h.roleId));
}

router.get('/settings/review', can('documents:view'), async (req, res, next) => {
  try {
    const { months, roleIds } = await reviewSettings(req.user.tenantId);
    return res.json({
      months,
      fallback: DEFAULT_REVIEW_MONTHS,
      roleIds,
      roles: await accountabilityStore.listRoles(req.user.tenantId),
      canReview: await mayReview(req.user.tenantId, req.user),
      outcomes: REVIEW_OUTCOMES,
      retireReasons: RETIRE_REASONS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/settings/review', can('documents:setup'), async (req, res, next) => {
  try {
    const current = await reviewSettings(req.user.tenantId);

    const months = req.body?.months === undefined
      ? current.months
      : normaliseReviewMonths(req.body.months);
    if (!months) return bad(res, 'a review period is a whole number of months, 1 to 120');

    let roleIds = current.roleIds;
    if (req.body?.roleIds !== undefined) {
      if (!Array.isArray(req.body.roleIds)) return bad(res, 'who may review is a list of roles');
      // Checked against the tenant's own roles, so a role id from
      // somewhere else cannot be written in and quietly grant nothing,
      // or worse, something.
      const known = new Set((await accountabilityStore.listRoles(req.user.tenantId)).map((r) => r.id));
      roleIds = [...new Set(req.body.roleIds.filter((id) => known.has(id)))];
    }

    await settingsStore.put(
      req.user.tenantId, settingsStore.Keys.DOCUMENT_REVIEW, { months, roleIds },
    );
    if (months !== current.months) {
      await req.audit({
        action: Actions.DOCUMENT_REVIEW_PERIOD_CHANGED, outcome: 'ok',
        objectType: 'setting', objectId: settingsStore.Keys.DOCUMENT_REVIEW,
        detail: { months, was: current.months },
      });
    }
    // Who may approve documentation is a permission change, so it is its
    // own line rather than a footnote on the period.
    if (req.body?.roleIds !== undefined
      && roleIds.join(',') !== current.roleIds.join(',')) {
      await req.audit({
        action: Actions.DOCUMENT_REVIEWERS_CHANGED, outcome: 'ok',
        objectType: 'setting', objectId: settingsStore.Keys.DOCUMENT_REVIEW,
        detail: { roleIds, was: current.roleIds },
      });
    }

    return res.json({
      months,
      fallback: DEFAULT_REVIEW_MONTHS,
      roleIds,
      roles: await accountabilityStore.listRoles(req.user.tenantId),
      canReview: await mayReview(req.user.tenantId, req.user),
      outcomes: REVIEW_OUTCOMES,
      retireReasons: RETIRE_REASONS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId', can('documents:add'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.clientId);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;
    const kind = req.body?.kind ?? KINDS[0].key;
    const named = titleForKind(kind, req.body?.title);
    if (!named.ok) return bad(res, named.error);

    const stands = await insteadOf(req.user.tenantId, req.body, { clientId: client.id });
    if (stands?.error) return bad(res, stands.error);
    if (stands?.conflict) return res.status(409).json({ error: stands.conflict });

    const document = await documentStore.create(req.user.tenantId, {
      ...req.body,
      insteadOfId: stands?.insteadOfId ?? null,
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
  can('documents:add'),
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
router.get('/images/:imageId', can('documents:view'), async (req, res, next) => {
  try {
    const image = await documentImageStore.findBytes(req.user.tenantId, req.params.imageId);
    // An image belonging to a document the user cannot see returns the
    // same 404 as one that does not exist.
    if (!image) return res.status(404).json({ error: 'not found' });
    const document = await documentStore.findById(req.user.tenantId, image.document_id);
    if (!document) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, document.clientId,
      { objectType: 'document_image', objectId: req.params.imageId })) return undefined;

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

// --- attachments --------------------------------------------------------------
//
// Glyn, 07/12/2026: a named allow list, not PDF only. The rules about
// what a file is live in domain/attachments.js, which is pure and
// tested without a database, because "is that really a PDF" is the
// part most likely to be wrong.
//
// Three things are deliberate here.
//
// The body parser takes any content type. The browser sets that header
// from the operating system's own guess and gets .vsdx wrong most of
// the time, so refusing on it would refuse real files for a reason
// nobody could act on. The extension picks the format, the bytes have
// to agree with it, and the content type that gets stored is ours. The
// 25 MB limit still applies to every byte read, whatever the header
// said.
//
// Attaching a file does not touch the document's version. A file is
// not a sentence in the prose, so somebody adding a diagram while
// somebody else is writing should not be a conflict for either of
// them.
//
// Everything comes back out as a download, images included. Nothing
// uploaded by a person is ever rendered on this origin, which is the
// whole reason SVG and HTML are not on the list.

router.post(
  '/:id/attachments',
  can('documents:add'),
  express.raw({ type: () => true, limit: MAX_ATTACHMENT }),
  // The body parser throws its own error before the handler below ever
  // runs, so a try/catch in there never sees it. Found by uploading a
  // 26 MB file and getting "request entity too large", which is true,
  // unhelpful, and not the sentence this product says to people.
  (err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return bad(res, 'That file is over 25 MB. Put it where big files live and link to it instead.');
    }
    return next(err);
  },
  async (req, res, next) => {
    try {
      const document = await loadDocument(req, res);
      if (!document) return undefined;

      const check = checkUpload({
        filename: req.query.filename,
        bytes: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      });
      if (!check.ok) return bad(res, check.error);

      const note = String(req.query.note ?? '').trim().slice(0, 300) || null;

      const attachment = await documentAttachmentStore.add(req.user.tenantId, {
        documentId: document.id,
        filename: check.filename,
        contentType: check.contentType,
        bytes: req.body,
        note,
        userId: req.user.id,
      });

      await req.audit({
        action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
        objectType: 'document', objectId: document.id, clientId: document.clientId,
        // What was stored and how big, never the bytes.
        detail: {
          change: 'attachment added',
          filename: attachment.filename,
          size: attachment.size,
          contentType: attachment.contentType,
        },
      });

      return res.status(201).json({ attachment });
    } catch (err) {
      return handle(err, res, next);
    }
  },
);

// Before /:id, which would read "attachments" as an id.
router.get('/attachments/:attachmentId', can('documents:view'), async (req, res, next) => {
  try {
    const attachment = await documentAttachmentStore.findBytes(
      req.user.tenantId, req.params.attachmentId,
    );
    // A file belonging to a document the user cannot see returns the
    // same 404 as one that does not exist.
    if (!attachment) return res.status(404).json({ error: 'not found' });
    const document = await documentStore.findById(req.user.tenantId, attachment.documentId);
    if (!document) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, document.clientId,
      { objectType: 'document_attachment', objectId: req.params.attachmentId })) return undefined;

    // A file leaving the platform is worth its own line in the log.
    // After this it is on somebody's laptop and nothing here governs
    // it, which is exactly what a compliance question asks about.
    await req.audit({
      action: Actions.DOCUMENT_ATTACHMENT_DOWNLOADED, outcome: 'ok',
      objectType: 'document_attachment', objectId: attachment.id,
      clientId: document.clientId,
      detail: {
        filename: attachment.filename,
        size: attachment.size,
        documentId: document.id,
        documentTitle: document.title,
      },
    });

    res.setHeader('Content-Type', attachment.contentType);
    res.setHeader('Content-Length', String(attachment.size));
    // Never rendered here, whatever it is. An attachment is somebody
    // else's file, and the one thing it must not do is run on an
    // origin holding a session that can read every client.
    res.setHeader('Content-Disposition', contentDisposition(attachment.filename));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // Not cached at all. A shared cache holding one client's documents
    // is the leak this route exists to prevent, and a disk cache on a
    // technician's laptop is the same leak more slowly.
    res.setHeader('Cache-Control', 'private, no-store');
    return res.end(attachment.bytes);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/attachments/:attachmentId', can('documents:delete'), async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    const existing = await documentAttachmentStore.findBytes(
      req.user.tenantId, req.params.attachmentId,
    );
    // Belonging to this document, not merely to this tenant. Without
    // it, the id of a file on a client nobody may see could be taken
    // off through a document they may.
    if (!existing || existing.documentId !== document.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const gone = await documentAttachmentStore.softDelete(
      req.user.tenantId, req.params.attachmentId,
    );
    if (!gone) return res.status(404).json({ error: 'not found' });

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { change: 'attachment removed', filename: gone.filename },
    });

    return res.json({
      attachments: await documentAttachmentStore.listForDocument(req.user.tenantId, document.id),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', can('documents:view'), async (req, res, next) => {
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
    const { months: tenantMonths } = await reviewSettings(req.user.tenantId);
    const latest = await documentReviewStore.latestFor(req.user.tenantId, document.id);
    // Only a universal document can be stood in for, so only a
    // universal document asks. An empty list and a document nobody has
    // an exception to are the same thing here, and the screen says so
    // in words rather than drawing an empty card.
    // Who does it differently. Narrowed to the clients this person may
    // see: the list names clients, and "four others do not do it this
    // way" is a sentence about clients they were not shown.
    const exceptions = document.scope === 'universal'
      ? visibleRows(accessOf(req), await documentStore.exceptionsTo(req.user.tenantId, document.id))
      : [];
    return res.json({
      document,
      exceptions,
      state: summarise(document, { systemName: document.systemName }),
      content: describedness(document.body),
      versionCount: history.length,
      // The files hanging off it, and what the screen is allowed to
      // tell somebody they may drop. The sentence comes from the same
      // catalogue the server refuses by, so the two can never say
      // different things.
      attachments: await documentAttachmentStore.listForDocument(
        req.user.tenantId, document.id,
      ),
      attachmentsAllowed: allowedInWords(),
      // For the file picker, so the dialog offers the same formats the
      // server will accept rather than a list the browser keeps its
      // own copy of and lets drift.
      attachmentsAccept: ATTACHMENT_EXTENSIONS,
      // Said in words here rather than on the screen, so "about 1.5
      // hours" is written once and every place that shows it agrees.
      // Null when nobody has said, which the screen draws as absent.
      minutesLabel: minutesInWords(document.body?.minutes),
      review: {
        tenantMonths,
        months: reviewMonthsFor(document, tenantMonths),
        overridden: normaliseReviewMonths(document.reviewMonths) !== null,
        // Who may press the button. The button is drawn either way and
        // the server refuses either way: this only decides what the
        // screen says about why.
        canReview: await mayReview(req.user.tenantId, req.user),
        latest,
        verdict: reviewVerdict(latest),
        stale: reviewIsStale(latest, document),
        count: await documentReviewStore.countFor(req.user.tenantId, document.id),
        // The three answers and the four reasons, so the dialog is built
        // from what the server will actually accept rather than from a
        // list the browser keeps its own copy of and lets drift.
        outcomes: REVIEW_OUTCOMES,
        retireReasons: RETIRE_REASONS,
      },
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('documents:edit'), async (req, res, next) => {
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
    // There is no "mark it read" shortcut here any more. A review date
    // moves because somebody reviewed the document, which is its own
    // route and leaves a row saying who did it and what they said.
    delete data.reviewedNow;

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

    // Standing in for a universal document is something only a client's
    // own document can do. The database says the same thing in a check
    // constraint; this is the half that can say why.
    const stands = await insteadOf(req.user.tenantId, req.body, {
      clientId: before.clientId, selfId: before.id,
    });
    if (stands?.error) return bad(res, stands.error);
    if (stands?.conflict) return res.status(409).json({ error: stands.conflict });
    if (stands) {
      if (before.scope !== 'client' && stands.insteadOfId) {
        return bad(res, 'a document that applies everywhere cannot stand in for another one');
      }
      data.insteadOfId = stands.insteadOfId;
      data.insteadOfTitle = stands.insteadOfTitle;
    } else {
      delete data.insteadOfTitle;
    }

    // Worked out once and used for both records. The history and the
    // audit log describing the same save differently is how two people
    // end up reading two accounts of one afternoon.
    const change = describeChange(before, { ...before, ...data });

    const document = await documentStore.update(
      req.user.tenantId, req.params.id, data, version, req.user.id, change,
    );

    await req.audit({
      action: Actions.DOCUMENT_CHANGED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { change },
    });
    return res.json({ document });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', can('documents:delete'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    // A universal document that clients have written their own answer
    // to does not go quietly. Deleting it would leave those documents
    // saying they are instead of something that is no longer there,
    // which reads on their page as a fact nobody can check.
    if (document.scope === 'universal') {
      const standing = await documentStore.exceptionsTo(req.user.tenantId, document.id);
      if (standing.length) {
        const who = standing.map((e) => e.clientName).join(', ');
        return res.status(409).json({
          error: standing.length === 1
            ? `${who} has their own answer to this one. Take that away first, or this leaves them pointing at nothing.`
            : `${standing.length} clients have their own answer to this one: ${who}. Take those away first, or this leaves them pointing at nothing.`,
        });
      }
    }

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

// How long it takes, typed by somebody who has done it.
router.patch('/:id/minutes', can('documents:edit'), async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => setMinutes(body, req.body?.minutes));
    return document ? res.json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:id/sections', can('documents:add'), async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => addSection(body, req.body?.title));
    return document ? res.status(201).json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id/sections/:key', can('documents:edit'), async (req, res, next) => {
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

router.delete('/:id/sections/:key', can('documents:delete'), async (req, res, next) => {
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

router.post('/:id/prerequisites', can('documents:add'), async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => addPrerequisite(body, req.body?.text));
    return document ? res.status(201).json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/prerequisites/:key', can('documents:delete'), async (req, res, next) => {
  try {
    const document = await saveBody(req, res, (body) => removePrerequisite(body, req.params.key));
    return document ? res.json({ document }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- reviewing ----------------------------------------------------------------
//
// The log is readable by anybody who can read the document, because "when
// was this last checked, and by whom" is part of knowing whether to trust
// it at 2am. Writing one is the restricted act.

router.get('/:id/reviews', can('documents:view'), async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    const reviews = await documentReviewStore.listFor(req.user.tenantId, document.id);
    await req.audit({
      action: Actions.DOCUMENT_REVIEWS_READ, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      detail: { reviews: reviews.length },
    });
    return res.json({
      reviews,
      current: document.version,
      canReview: await mayReview(req.user.tenantId, req.user),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:id/reviews', can('documents:add'), async (req, res, next) => {
  try {
    const document = await loadDocument(req, res);
    if (!document) return undefined;

    if (!(await mayReview(req.user.tenantId, req.user))) {
      // Refused, and recorded as refused. Somebody trying to approve
      // documentation they are not a reviewer for is worth a row.
      await req.audit({
        action: Actions.DOCUMENT_REVIEWED, outcome: 'denied',
        objectType: 'document', objectId: document.id, clientId: document.clientId,
        detail: { reason: 'not a reviewer' },
      });
      return res.status(403).json({ error: 'you are not a reviewer for documents' });
    }

    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    if (version !== document.version) {
      return res.status(409).json({ error: 'that document changed since you opened it' });
    }

    const { months } = await reviewSettings(req.user.tenantId);
    const plan = planReview(req.body ?? {}, {
      months: reviewMonthsFor(document, months),
      now: new Date(),
    });

    // The review row first. If the follow-on edit fails, a review that
    // happened is still recorded, which is the right way round: the log
    // is the record, and the document's date is derived from it.
    const review = await documentReviewStore.record(req.user.tenantId, {
      documentId: document.id,
      outcome: plan.review.outcome,
      reason: plan.review.reason,
      note: plan.review.note,
      documentVersion: document.version,
      reviewedBy: req.user.id,
    });

    let after = document;
    if (Object.keys(plan.document).length) {
      after = await documentStore.update(
        req.user.tenantId, document.id, plan.document, document.version, req.user.id,
        `Reviewed: ${plan.review.outcome}`,
      );
    }

    await req.audit({
      action: Actions.DOCUMENT_REVIEWED, outcome: 'ok',
      objectType: 'document', objectId: document.id, clientId: document.clientId,
      // The note is somebody's words about a client's documentation and
      // does not belong in the audit trail. That there is one does.
      detail: {
        outcome: plan.review.outcome,
        reason: plan.review.reason,
        noted: Boolean(plan.review.note),
        reviewedVersion: document.version,
      },
    });

    return res.status(201).json({
      review,
      document: after,
      verdict: reviewVerdict(review),
      count: await documentReviewStore.countFor(req.user.tenantId, document.id),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- history -----------------------------------------------------------------

router.get('/:id/versions', can('documents:view'), async (req, res, next) => {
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

router.get('/:id/versions/:version', can('documents:view'), async (req, res, next) => {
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
router.post('/:id/versions/:version/restore', can('documents:add'), async (req, res, next) => {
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
