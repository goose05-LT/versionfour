// Thin routes. The rules live in domain/assetTypes.js and
// domain/assetImport.js.

import express from 'express';

import * as assetService from './assetService.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import * as assetLinkStore from '../stores/assetLinkStore.js';
import * as installationStore from '../stores/certificateInstallationStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import {
  TARGETS, describeCertificatesHere, installationEdit,
  summarise as summariseInstallations, validateInstallation,
} from '../domain/certificateInstallations.js';
import { assetUrl } from '../domain/haloLinks.js';
import { SECTION_GROUPS } from '../domain/assetTypes.js';
import {
  FIELD_TYPES, validateField, validateValues, groupBySection, completeness, uniqueKey,
} from '../domain/assetFields.js';
import { RELATIONS, validateRelationship, describeFor } from '../domain/assetLinks.js';
import { resolveFieldValue } from '../domain/assetFieldSources.js';
import { requireAuth, can } from '../auth/guards.js';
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

router.get('/types', can('assets:view'), async (req, res, next) => {
  try {
    return res.json({ types: await assetService.listTypes(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

// The section a type is being put in, checked against this tenant's own.
// Returns null when none was asked for, false when the caller named one
// that does not exist, which is a 400 rather than a quiet null: a type
// landing nowhere because of a typo is exactly the failure this whole
// change exists to stop.
async function sectionIdFrom(req) {
  if (req.body?.sectionId === undefined) return null;
  if (req.body.sectionId === null || req.body.sectionId === '') return null;
  const section = await assetTypeStore.findSection(req.user.tenantId, req.body.sectionId);
  return section ? section.id : false;
}

router.post('/types', can('assets:setup'), async (req, res, next) => {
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

    // Where it appears on a client page. Null is the default and a real
    // answer: the type is in Assets and has no section of its own.
    const sectionId = await sectionIdFrom(req);
    if (sectionId === false) return res.status(400).json({ error: 'That section does not exist' });

    const type = await assetTypeStore.createType(req.user.tenantId, {
      key,
      name,
      kind,
      sectionId,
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

router.patch('/types/:id', can('assets:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });

    // undefined leaves the section alone; null takes the type out of one.
    // Both are things somebody means, so they are told apart here.
    let sectionId;
    if (req.body?.sectionId !== undefined) {
      sectionId = await sectionIdFrom(req);
      if (sectionId === false) return res.status(400).json({ error: 'That section does not exist' });
    }

    const type = await assetTypeStore.updateType(req.user.tenantId, req.params.id, version, {
      name: typeof req.body?.name === 'string' ? req.body.name.trim() : undefined,
      kind: ['device', 'record', 'service'].includes(req.body?.kind) ? req.body.kind : undefined,
      sort: req.body?.sort === undefined ? undefined : Number.parseInt(req.body.sort, 10),
      sectionId,
    });
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'asset_type',
      objectId: type.id,
      detail: { name: type.name, kind: type.kind, sectionId: type.sectionId ?? null },
    });
    return res.json({ type });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/types/:id', can('assets:setup'), async (req, res, next) => {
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

// --- sections ---------------------------------------------------------------
//
// Where a type shows up on a client page. Readable by anybody, because
// the client menu is drawn from these and everybody draws the menu.
// Writable by an administrator, because it changes the shape of the page
// for every client at once.

router.get('/sections', can('assets:view'), async (req, res, next) => {
  try {
    return res.json({
      sections: await assetTypeStore.listSections(req.user.tenantId),
      groups: SECTION_GROUPS,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sections', can('assets:setup'), async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
    if (name === '') return res.status(400).json({ error: 'A section needs a name' });

    const groupName = SECTION_GROUPS.includes(req.body?.groupName)
      ? req.body.groupName : null;
    if (!groupName) {
      return res.status(400).json({
        error: `A section sits under ${SECTION_GROUPS.join(' or ')}`,
      });
    }

    // Derived from the name, like a type's. Nobody adding "Printers and
    // scanners" should have to know there is such a thing as a key.
    const existing = await assetTypeStore.listSections(req.user.tenantId);
    const key = uniqueKey(name, existing.map((s) => s.key));
    if (!key) return res.status(400).json({ error: 'That name does not make a usable key' });

    const inGroup = existing.filter((s) => s.groupName === groupName);
    const section = await assetTypeStore.createSection(req.user.tenantId, {
      key,
      name,
      groupName,
      // On the end of its group, not in the middle of the seeded ones.
      sort: Math.max(0, ...inGroup.map((s) => s.sort ?? 0)) + 10,
    });
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'client_section',
      objectId: section.id,
      detail: { created: true, key, name, groupName },
    });
    return res.status(201).json({ section });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/sections/:id', can('assets:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });

    if (req.body?.groupName !== undefined && !SECTION_GROUPS.includes(req.body.groupName)) {
      return res.status(400).json({ error: `A section sits under ${SECTION_GROUPS.join(' or ')}` });
    }

    const section = await assetTypeStore.updateSection(
      req.user.tenantId, req.params.id, version,
      {
        name: typeof req.body?.name === 'string' ? req.body.name.replace(/\s+/g, ' ').trim() : undefined,
        groupName: req.body?.groupName,
        sort: req.body?.sort === undefined ? undefined : Number.parseInt(req.body.sort, 10),
      },
    );
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'client_section',
      objectId: section.id,
      detail: { name: section.name, groupName: section.groupName },
    });
    return res.json({ section });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/sections/:id', can('assets:setup'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    await assetTypeStore.deleteSection(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.ASSET_TYPE_CHANGED,
      outcome: 'ok',
      objectType: 'client_section',
      objectId: req.params.id,
      detail: { deleted: true },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// The mapping worklist, and confirming one.
router.get('/mappings', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.mappingView(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/mappings/:sourceId', can('assets:setup'), async (req, res, next) => {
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
router.put('/mappings/:sourceId/exclude', can('assets:setup'), async (req, res, next) => {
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

router.post('/mappings/accept-suggestions', can('assets:setup'), async (req, res, next) => {
  try {
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String) : null;
    return res.json(await assetService.acceptSuggestions(req, req.user.tenantId, { only }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/import/filter', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.getFilter(req.user.tenantId));
  } catch (err) {
    return next(err);
  }
});

router.put('/import/filter', can('assets:setup'), async (req, res, next) => {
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

router.post('/import/preview', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.preview(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/import/apply', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.apply(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/summary', can('assets:view'), async (req, res, next) => {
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

router.get('/types/:id/fields', can('assets:view'), async (req, res, next) => {
  try {
    return res.json({
      fields: await assetFieldStore.listForType(req.user.tenantId, req.params.id),
      fieldTypes: FIELD_TYPES,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/types/:id/fields', can('assets:setup'), async (req, res, next) => {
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

router.patch('/fields/:id', can('assets:setup'), async (req, res, next) => {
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

router.delete('/fields/:id', can('assets:setup'), async (req, res, next) => {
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

router.put('/types/:id/fields/order', can('assets:setup'), async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const moved = await assetFieldStore.reorder(req.user.tenantId, req.params.id, ids);
    return res.json({ moved });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- one asset ---------------------------------------------------------------

router.get('/:id', can('assets:view'), async (req, res, next) => {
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

    // Both directions, because the question is asked both ways.
    //
    // On a certificate: if this lapses on Thursday, what stops working.
    // On a server: what is going to break here when something expires.
    // The second is the one nobody can answer today, and it is the one
    // asked during an outage.
    const [installedPlaces, certificatesHere] = await Promise.all([
      asset.typeKey === 'ssl_certificate'
        ? installationStore.listForCertificate(req.user.tenantId, asset.id)
        : Promise.resolve([]),
      installationStore.listForInstalledAsset(req.user.tenantId, asset.id),
    ]);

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
      // Only on a certificate. An empty block on a laptop would be a
      // question that does not apply, drawn as documentation missing.
      installations: asset.typeKey === 'ssl_certificate'
        ? summariseInstallations(installedPlaces)
        : null,
      // On anything. A server, a firewall, a load balancer: the useful
      // page is the one that says what breaks here.
      certificatesHere: describeCertificatesHere(certificatesHere),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Writing a thing down that no integration reports.
//
// Glyn, 08/12/2026: "assume integrations wont exist for every platform.
// Therefore, everything must have the ability to manually add it, with
// the fields we need."
//
// Until today every row in `assets` came from the Halo import or a
// registrar adoption, so a client application nobody syncs, a VPN no
// system reports and a certificate bought somewhere else could not be
// documented at all. The one thing with admin-defined types and fields
// was the one thing nobody could type in.
//
// Narrow on purpose: a client, a type, a name and optionally a site.
// The fields come next, through the editor that already exists, because
// a creation form that asks for everything is a creation form nobody
// finishes.
router.post('/', can('assets:add'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;

    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
    if (name === '') return res.status(400).json({ error: 'It needs a name' });

    const client = await clientStore.findById(tenantId, req.body?.clientId);
    // The same answer for a client that does not exist and one this
    // person may not see. refuse() handles the second; this is the first,
    // and they must not be told apart from outside.
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'asset' })) return undefined;

    // A type is required here, unlike an import, which has to cope with
    // Halo types nobody has mapped. Somebody writing a thing down knows
    // what it is, and a typeless asset has no fields and no section.
    const type = req.body?.assetTypeId
      ? await assetTypeStore.findType(tenantId, req.body.assetTypeId)
      : null;
    if (!type) return res.status(400).json({ error: 'Pick what kind of thing it is' });

    // A site is optional and, when given, has to be this client's. A
    // site belonging to somebody else would put one client's documented
    // thing on another client's page.
    let siteId = null;
    if (req.body?.siteId) {
      const site = await siteStore.findById(tenantId, req.body.siteId);
      if (!site || site.clientId !== client.id) {
        return res.status(400).json({ error: 'That site does not belong to this client' });
      }
      siteId = site.id;
    }

    const asset = await assetStore.createFromSource(tenantId, {
      clientId: client.id,
      siteId,
      name,
      assetTypeId: type.id,
      source: 'hand',
    });

    await req.audit({
      action: Actions.ASSET_CREATED,
      outcome: 'ok',
      objectType: 'asset',
      objectId: asset.id,
      clientId: client.id,
      detail: { byHand: true, name, type: type.key },
    });
    return res.status(201).json({ asset });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/:id/fields', can('assets:edit'), async (req, res, next) => {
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

router.post('/:id/links', can('assets:add'), async (req, res, next) => {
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

router.delete('/:id/links/:linkId', can('assets:delete'), async (req, res, next) => {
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

// --- where a certificate is installed ---------------------------------------
//
// Glyn, 08/12/2026: "I would also like to link SSL certificates to things
// like servers and applications and add notes as to where they are
// installed."
//
// Hung off the asset rather than given its own top-level path, because
// every one of these is a fact about one certificate and the entitlement
// check is the certificate's client. A route that took an installation id
// on its own would have to look the client up to know whether to answer,
// which is the same check written in a place it is easier to forget.

// Everything a person needs to fill the form in: the client's own assets
// to point at, and the systems list.
router.get('/:id/installations/options', can('assets:view'), async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const [assets, systems] = await Promise.all([
      assetStore.listForClient(req.user.tenantId, asset.clientId),
      accountabilityStore.listSystems(req.user.tenantId, { includeRetired: false }),
    ]);

    return res.json({
      targets: TARGETS,
      // This client's own, and never another's. A certificate is
      // installed on this client's kit, and offering a list of every
      // asset in the tenant would be a client list with a search box.
      assets: assets
        .filter((a) => a.id !== asset.id && a.status !== 'archived')
        .map((a) => ({ id: a.id, name: a.name, typeName: a.typeName ?? a.sourceTypeName ?? null })),
      systems: systems.map((s) => ({ id: s.id, name: s.name })),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:id/installations', can('assets:add'), async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const checked = validateInstallation(req.body ?? {});
    if (!checked.ok) return res.status(400).json({ error: checked.error });

    // The thing it is installed on has to be one this person may see,
    // and a record of another client's server on this certificate would
    // put one client's infrastructure on another client's page.
    if (checked.installation.installedOnAssetId) {
      const target = await assetStore
        .findForDetail(req.user.tenantId, checked.installation.installedOnAssetId);
      if (!target) return res.status(404).json({ error: 'not found' });
      if (await refuse(req, res, target.clientId,
        { objectType: 'asset', objectId: target.id })) return undefined;
      if (target.clientId !== asset.clientId) {
        return res.status(400).json({
          error: 'That belongs to a different client. A certificate is installed on its own client\'s kit.',
        });
      }
      if (target.id === asset.id) {
        return res.status(400).json({ error: 'A certificate is not installed on itself.' });
      }
    }

    const saved = await installationStore.create(req.user.tenantId, {
      // Carried from the certificate, never from the request, because
      // this is what entitlement is checked against next time.
      clientId: asset.clientId,
      certificateId: asset.id,
      ...checked.installation,
      createdBy: req.user.id,
    });

    await req.audit({
      action: Actions.CERTIFICATE_INSTALLED, outcome: 'ok',
      objectType: 'asset', objectId: asset.id, clientId: asset.clientId,
      detail: { certificate: asset.name, where: checked.installation.location ?? 'a documented thing' },
    });

    return res.status(201).json(await installationsFor(req, asset));
  } catch (err) {
    return handle(err, res, next);
  }
});

// Editing the note, moving it, or saying you went and looked.
//
// Confirming is its own act and its own audit line. A correction to the
// wording is not somebody having gone and checked, and the store keeps
// those apart; this keeps the trail apart too.
router.put('/:id/installations/:installationId', can('assets:edit'), async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const existing = await installationStore.find(req.user.tenantId, req.params.installationId);
    // An installation of another certificate returns the same 404 as one
    // that does not exist.
    if (!existing || existing.certificateId !== asset.id) {
      return res.status(404).json({ error: 'not found' });
    }

    const edit = installationEdit(req.body ?? {});
    if (!edit.ok) return res.status(400).json({ error: edit.error });

    const { confirm } = edit;
    const patch = { confirm, confirmedBy: confirm ? req.user.id : null };
    if (!confirm) Object.assign(patch, edit.installation);

    await installationStore.update(
      req.user.tenantId, existing.id, Number(req.body?.version ?? existing.version), patch,
    );

    await req.audit({
      action: confirm
        ? Actions.CERTIFICATE_INSTALLATION_CONFIRMED
        : Actions.CERTIFICATE_INSTALLATION_CHANGED,
      outcome: 'ok',
      objectType: 'asset', objectId: asset.id, clientId: asset.clientId,
      detail: { certificate: asset.name },
    });

    return res.json(await installationsFor(req, asset));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/installations/:installationId', can('assets:delete'), async (req, res, next) => {
  try {
    const asset = await assetStore.findForDetail(req.user.tenantId, req.params.id);
    if (!asset) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, asset.clientId,
      { objectType: 'asset', objectId: asset.id })) return undefined;

    const existing = await installationStore.find(req.user.tenantId, req.params.installationId);
    if (!existing || existing.certificateId !== asset.id) {
      return res.status(404).json({ error: 'not found' });
    }

    // Nothing is hard deleted. A certificate that used to be on a server
    // is a fact somebody may need next week working out what changed.
    await installationStore.remove(
      req.user.tenantId, existing.id, Number(req.body?.version ?? existing.version),
    );

    await req.audit({
      action: Actions.CERTIFICATE_INSTALLATION_REMOVED, outcome: 'ok',
      objectType: 'asset', objectId: asset.id, clientId: asset.clientId,
      detail: { certificate: asset.name },
    });

    return res.json(await installationsFor(req, asset));
  } catch (err) {
    return handle(err, res, next);
  }
});

async function installationsFor(req, asset) {
  const rows = await installationStore.listForCertificate(req.user.tenantId, asset.id);
  return summariseInstallations(rows);
}

// --- where a field's value comes from ---------------------------------------
//
// Administrator only, like the field list itself: deciding that Halo's
// Serial Number fills ours is a decision about what the whole tenant
// documents, not a preference.

router.get('/types/:id/sources', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.fieldSourceView(req.user.tenantId, req.params.id));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/sources/read', can('assets:setup'), async (req, res, next) => {
  try {
    return res.json(await assetService.readFieldCatalogue(req, req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/fields/:id/source', can('assets:setup'), async (req, res, next) => {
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

router.delete('/fields/:id/source', can('assets:setup'), async (req, res, next) => {
  try {
    await assetService.unmapField(req, req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Add a field and map it in one step.
router.post('/types/:id/fields/from-source', can('assets:setup'), async (req, res, next) => {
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
