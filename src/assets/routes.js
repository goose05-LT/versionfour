// Thin routes. The rules live in domain/assetTypes.js and
// domain/assetImport.js.

import express from 'express';

import * as assetService from './assetService.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import * as assetLinkStore from '../stores/assetLinkStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import { assetUrl } from '../domain/haloLinks.js';
import {
  FIELD_TYPES, validateField, validateValues, groupBySection, completeness, uniqueKey,
} from '../domain/assetFields.js';
import { RELATIONS, validateRelationship, describeFor } from '../domain/assetLinks.js';
import { resolveFieldValue } from '../domain/assetFieldSources.js';
import { requireAuth, requireAdmin } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.name === 'ConnectorNotConfigured') {
    return res.status(503).json({ error: err.message, needsConnector: true });
  }
  if (err.name === 'HaloError') {
    return res.status(err.status >= 500 ? 502 : err.status)
      .json({ error: err.message, detail: err.detail ?? null });
  }
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

router.get('/types', async (req, res, next) => {
  try {
    return res.json({ types: await assetService.listTypes(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/types', requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
    if (name === '') return res.status(400).json({ error: 'A type needs a name' });
    const kind = ['device', 'record', 'service'].includes(req.body?.kind) ? req.body.kind : 'device';

    // The key is derived from the name rather than demanded from the
    // caller. It used to be required, which meant the Add a type button
    // could not work at all: nobody adding "Out-of-band Management" on
    // a screen should have to know there is such a thing as a key, and
    // the browser was quite reasonably not sending one.
    const existing = await assetTypeStore.listTypes(req.user.tenantId, { includeDeleted: true });
    const key = req.body?.key
      ? String(req.body.key).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')
      : uniqueKey(name, existing.map((t) => t.key));
    if (!key) return res.status(400).json({ error: 'That name does not make a usable key' });

    const type = await assetTypeStore.createType(req.user.tenantId, {
      key,
      name,
      kind,
      // On the end of the list, not in the middle of the seeded ones.
      sort: Number.parseInt(req.body?.sort, 10)
        || (Math.max(0, ...existing.map((t) => t.sort ?? 0)) + 10),
    });
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'asset_type',
      objectId: type.id,
      detail: { created: true, key, name, kind },
    });
    return res.status(201).json({ type });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/types/:id', requireAdmin, async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    const type = await assetTypeStore.updateType(req.user.tenantId, req.params.id, version, {
      name: typeof req.body?.name === 'string' ? req.body.name.trim() : undefined,
      kind: ['device', 'record', 'service'].includes(req.body?.kind) ? req.body.kind : undefined,
      sort: req.body?.sort === undefined ? undefined : Number.parseInt(req.body.sort, 10),
    });
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'asset_type',
      objectId: type.id,
      detail: { name: type.name, kind: type.kind },
    });
    return res.json({ type });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/types/:id', requireAdmin, async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    await assetTypeStore.deleteType(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'asset_type',
      objectId: req.params.id,
      detail: { deleted: true },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// The mapping worklist, and confirming one.
router.get('/mappings', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.mappingView(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/mappings/:sourceId', requireAdmin, async (req, res, next) => {
  try {
    // null is a legitimate decision: back to unmapped.
    const assetTypeId = req.body?.assetTypeId ?? null;
    return res.json(await assetService.confirmMapping(req, req.user.tenantId, {
      sourceId: req.params.sourceId,
      assetTypeId,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

// Confirms every suggestion at once. The list and its reasoning are on
// screen first, so this is a person deciding, not the rules deciding.
// Excluding a type: a decision that it does not belong here. Different
// from not having decided, and recorded as such.
router.put('/mappings/:sourceId/exclude', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.excludeType(req, req.user.tenantId, {
      sourceId: req.params.sourceId,
      reason: typeof req.body?.reason === 'string' ? req.body.reason.trim() : null,
      undo: req.body?.undo === true,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/mappings/accept-suggestions', requireAdmin, async (req, res, next) => {
  try {
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String) : null;
    return res.json(await assetService.acceptSuggestions(req, req.user.tenantId, { only }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/import/filter', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.getFilter(req.user.tenantId));
  } catch (err) {
    return next(err);
  }
});

router.put('/import/filter', requireAdmin, async (req, res, next) => {
  try {
    const saved = await assetService.saveFilter(req.user.tenantId, req.body?.filter, {
      version: req.body?.version ?? null,
    });
    await req.audit({
      action: Actions.ASSET_IMPORT_PREVIEW, outcome: 'ok',
      objectType: 'asset_import', detail: { change: 'filter saved', ...saved.filter },
    });
    return res.json(saved);
  } catch (err) {
    if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
    return next(err);
  }
});

router.post('/import/preview', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.preview(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/import/apply', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.apply(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/summary', async (req, res, next) => {
  try {
    const [byType, totals, fields] = await Promise.all([
      assetStore.countsByType(req.user.tenantId, accessOf(req)),
      assetStore.counts(req.user.tenantId, accessOf(req)),
      // How many fields each type has, so the type list can say which
      // ones nobody has set up yet.
      assetFieldStore.listAll(req.user.tenantId),
    ]);
    const fieldCounts = {};
    for (const field of fields) {
      fieldCounts[field.assetTypeId] = (fieldCounts[field.assetTypeId] ?? 0) + 1;
    }
    return res.json({ byType, counts: totals, fieldCounts });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the fields a type has --------------------------------------------------
//
// Reading is open to anybody signed in, because the client page draws a
// form from them. Changing them is an administrator's job: a field list
// is a decision about what the whole tenant documents.

router.get('/types/:id/fields', async (req, res, next) => {
  try {
    return res.json({
      fields: await assetFieldStore.listForType(req.user.tenantId, req.params.id),
      fieldTypes: FIELD_TYPES,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/types/:id/fields', requireAdmin, async (req, res, next) => {
  try {
    const existing = await assetFieldStore.listForType(req.user.tenantId, req.params.id);
    const checked = validateField(req.body ?? {}, {
      taken: existing.map((f) => f.key),
    });
    if (!checked.ok) return res.status(400).json({ error: checked.error });

    // A new field goes on the end rather than at the top, because the
    // order of a form is a decision somebody already made.
    const field = {
      ...checked.field,
      position: existing.length === 0
        ? 0
        : Math.max(...existing.map((f) => f.position)) + 1,
    };
    const saved = await assetFieldStore.create(req.user.tenantId, req.params.id, field);
    await req.audit({
      action: Actions.ASSET_FIELD_CHANGED, outcome: 'ok',
      objectType: 'asset_type_field', objectId: saved.id,
      detail: { change: 'field added', assetTypeId: req.params.id, key: saved.key },
    });
    return res.status(201).json({ field: saved });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/fields/:id', requireAdmin, async (req, res, next) => {
  try {
    // The key is never changed: it is what every value already typed is
    // stored under. Carried through from the body rather than taken from
    // the request, so a client sending one cannot move the data.
    const checked = validateField({ ...req.body, key: 'kept' }, {});
    if (!checked.ok) return res.status(400).json({ error: checked.error });

    const saved = await assetFieldStore.update(
      req.user.tenantId, req.params.id, checked.field,
      { version: req.body?.version ?? null },
    );
    await req.audit({
      action: Actions.ASSET_FIELD_CHANGED, outcome: 'ok',
      objectType: 'asset_type_field', objectId: saved.id,
      detail: { change: 'field changed', key: saved.key },
    });
    return res.json({ field: saved });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/fields/:id', requireAdmin, async (req, res, next) => {
  try {
    const removed = await assetFieldStore.remove(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.ASSET_FIELD_CHANGED, outcome: 'ok',
      objectType: 'asset_type_field', objectId: removed.id,
      detail: { change: 'field removed', key: removed.key },
    });
    // Nothing typed is destroyed. The values stay in assets.fields and
    // come back if the field does, and the screen says so.
    return res.json({ removed: true, key: removed.key });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/types/:id/fields/order', requireAdmin, async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const moved = await assetFieldStore.reorder(req.user.tenantId, req.params.id, ids);
    return res.json({ moved });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- one asset ---------------------------------------------------------------

router.get('/:id', async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    // A record belonging to a client the user cannot see returns the same
    // 404 as one that does not exist.
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const fields = asset.assetTypeId
      ? await assetFieldStore.listForType(req.user.tenantId, asset.assetTypeId)
      : [];

    await req.audit({
      action: Actions.ASSET_READ, outcome: 'ok',
      objectType: 'asset', objectId: asset.id, clientId: asset.clientId,
      detail: { name: asset.name },
    });

    const halo = await connectorStore
      .findForDisplay(req.user.tenantId, 'psa', 'halo').catch(() => null);

    const links = await assetLinkStore.listForAsset(req.user.tenantId, asset.id);

    // Which value a person sees and where it came from, decided here
    // rather than in the browser. Hand written beats imported, and a
    // disagreement is shown rather than resolved by whoever wrote last.
    const values = Object.fromEntries(fields.map((field) => [
      field.key,
      resolveFieldValue(field, {
        typed: asset.fields ?? {},
        imported: asset.importedFields ?? {},
      }),
    ]));
    // A field Halo answered is answered. Counting only what somebody
    // typed would report a documented asset as empty.
    const answered = Object.fromEntries(
      Object.entries(values)
        .filter(([, v]) => v.value !== null && v.value !== undefined)
        .map(([key, v]) => [key, v.value]),
    );

    return res.json({
      asset: { ...asset, haloUrl: assetUrl(halo?.config?.url ?? null, asset.haloId) },
      fields,
      groups: groupBySection(fields),
      completeness: completeness(fields, answered),
      values,
      // One row per fact, read from this asset's point of view.
      links: describeFor(asset.id, links),
      relations: RELATIONS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/:id/fields', async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;
    if (!asset.assetTypeId) {
      return res.status(400).json({
        error: 'This asset has no VersionFour type yet, so there are no fields to fill in. The type map is on the Assets import.',
      });
    }

    const fields = await assetFieldStore.listForType(req.user.tenantId, asset.assetTypeId);
    // Never trust a computed value from the client. The browser sends
    // what somebody typed and this decides what is stored.
    const checked = validateValues(fields, req.body?.values ?? {});
    if (!checked.ok) {
      return res.status(400).json({ error: checked.problems[0].error, problems: checked.problems });
    }

    const saved = await assetStore.saveFields(
      req.user.tenantId, req.params.id, checked.values,
      { version: req.body?.version ?? null },
    );
    await req.audit({
      action: Actions.ASSET_FIELDS_SAVED, outcome: 'ok',
      objectType: 'asset', objectId: saved.id, clientId: saved.clientId,
      detail: { change: 'fields saved', answered: Object.keys(checked.values).length },
    });
    return res.json({
      asset: saved,
      completeness: completeness(fields, saved.fields ?? {}),
      dropped: checked.dropped,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- how one asset relates to another ---------------------------------------

router.post('/:id/links', async (req, res, next) => {
  try {
    const from = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!from) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, from.clientId,
      { objectType: 'asset', objectId: from.id })) return undefined;

    const to = await assetStore.findForDetail(req.user.tenantId, String(req.body?.toAssetId ?? ''));
    // The far asset returns the same 404 as one that does not exist, so
    // this cannot be used to find out whether an id is real. The same
    // applies to one that is real and is not theirs: a link is a way to
    // ask about an asset, so both ends are checked.
    if (!to) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, to.clientId,
      { objectType: 'asset', objectId: to.id })) return undefined;

    // Established here from the database, never taken from the browser.
    const checked = validateRelationship({
      fromAssetId: from.id,
      toAssetId: to.id,
      relationKey: req.body?.relation,
      note: req.body?.note,
    }, { sameClient: from.clientId === to.clientId });
    if (!checked.ok) return res.status(400).json({ error: checked.error });

    const saved = await assetLinkStore.create(req.user.tenantId, {
      clientId: from.clientId,
      ...checked.value,
      userId: req.user.id,
    });
    await req.audit({
      action: Actions.ASSET_LINKED, outcome: 'ok',
      objectType: 'asset', objectId: from.id, clientId: from.clientId,
      detail: { relation: saved.relation, to: to.name },
    });

    const links = await assetLinkStore.listForAsset(req.user.tenantId, from.id);
    return res.status(201).json({ links: describeFor(from.id, links) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/links/:linkId', async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const removed = await assetLinkStore.remove(req.user.tenantId, req.params.linkId);
    await req.audit({
      action: Actions.ASSET_UNLINKED, outcome: 'ok',
      objectType: 'asset', objectId: asset.id, clientId: asset.clientId,
      detail: { relation: removed.relation },
    });

    const links = await assetLinkStore.listForAsset(req.user.tenantId, asset.id);
    return res.json({ links: describeFor(asset.id, links) });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- where a field's value comes from ---------------------------------------
//
// Administrator only, like the field list itself: deciding that Halo's
// Serial Number fills ours is a decision about what the whole tenant
// documents, not a preference.

router.get('/types/:id/sources', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.fieldSourceView(req.user.tenantId, req.params.id));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sources/read', requireAdmin, async (req, res, next) => {
  try {
    return res.json(await assetService.readFieldCatalogue(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/fields/:id/source', requireAdmin, async (req, res, next) => {
  try {
    const sourceFieldId = String(req.body?.sourceFieldId ?? '').trim();
    if (sourceFieldId === '') {
      return res.status(400).json({ error: 'Pick a Halo field' });
    }
    const saved = await assetService.mapField(req, req.user.tenantId, {
      assetTypeFieldId: req.params.id,
      sourceFieldId,
    });
    return res.json({ source: saved });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/fields/:id/source', requireAdmin, async (req, res, next) => {
  try {
    await assetService.unmapField(req, req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Add a field and map it in one step.
router.post('/types/:id/fields/from-source', requireAdmin, async (req, res, next) => {
  try {
    const sourceFieldId = String(req.body?.sourceFieldId ?? '').trim();
    if (sourceFieldId === '') {
      return res.status(400).json({ error: 'Pick a Halo field' });
    }
    const field = await assetService.addFieldFromSource(
      req, req.user.tenantId, req.params.id, sourceFieldId,
    );
    return res.status(201).json({ field });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
