// Thin routes. Every rule lives in domain/clientImport.js or the service.
//
// Every read of client data is checked on the server and recorded, not just
// on the list screen.

import express from 'express';

import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import { listColumns } from '../domain/assetFields.js';
import { resolveFieldValue } from '../domain/assetFieldSources.js';
import * as connectorStore from '../stores/connectorStore.js';
import * as planStore from '../stores/planStore.js';
import { clientUrl, siteUrl, assetUrl } from '../domain/haloLinks.js';
import { describeClientIntegrations } from '../domain/clientIntegrations.js';
import { CATALOGUE, getHaloConnector } from '../connectors/index.js';
import * as importService from './clientImportService.js';
import { ensureSelf } from '../provisioning/provisionService.js';
import { requireAuth, can } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';
import { formatAddress } from '../domain/siteImport.js';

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

router.get('/', can('clients:view'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const filters = {
      status: req.query.status || null,
      topLevelId: req.query.topLevelId ? Number.parseInt(req.query.topLevelId, 10) : null,
      search: req.query.search || null,
      includeArchived: req.query.includeArchived === 'true',
      teamId: req.query.teamId || null,
      accountManagerId: req.query.accountManagerId || null,
      // Mine is resolved from the session, never from the query, so one
      // person cannot ask for another's list by editing a url.
      mine: req.query.mine === 'true' ? req.user.id : null,
      // Resolved from the session like `mine`, and for the same reason.
      // The difference is that this one is not a filter the person can
      // clear: it is the part of the list that was never theirs.
      access: accessOf(req),
    };
    const [clients, counts, topLevels, siteCounts, siteTotals, assetCounts, ownership] = await Promise.all([
      clientStore.list(tenantId, filters),
      // Every number beside the list is narrowed the same way the list
      // is. A chip saying 65 over a list of three is the count the list
      // was keeping back.
      clientStore.counts(tenantId, filters.access),
      clientStore.topLevelsInUse(tenantId, filters.access),
      siteStore.countsByClient(tenantId),
      siteStore.counts(tenantId, filters.access),
      assetStore.countsByClient(tenantId),
      clientStore.ownershipOptions(tenantId, filters.access),
    ]);

    await req.audit({
      action: Actions.CLIENTS_READ,
      outcome: 'ok',
      objectType: 'clients',
      // The access object is not in the detail. It is a property of the
      // person, who is already on the row as the actor, and writing a
      // list of client ids into every list read would bury the trail
      // under the same answer over and over.
      detail: {
        returned: clients.length,
        filters: { ...filters, access: undefined },
        accessMode: filters.access.mode,
      },
    });

    return res.json({
      clients: clients.map((c) => ({ ...c, siteCount: siteCounts.get(c.id) ?? 0, assetCount: assetCounts.get(c.id) ?? 0 })),
      counts,
      topLevels,
      siteCounts: siteTotals,
      ownership,
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Who looks after a client. Kept apart from the Halo import on purpose: Halo
// does not know about Lindentech's teams, so a sync must never clear this.
router.patch('/:id/ownership', can('clients:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return res.status(400).json({ error: 'version is required' });
    // Checked before the write, not after. A refusal that has already
    // changed the row is not a refusal.
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;

    const client = await clientStore.setOwnership(
      req.user.tenantId, req.params.id, req.body, version,
    );
    await req.audit({
      action: Actions.CLIENT_OWNERSHIP_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: client.id,
      detail: {
        teamId: client.teamId ?? null,
        accountManagerUserId: client.accountManagerUserId ?? null,
        // Which of the two answers is now live, so the trail says
        // whether somebody took the field off the import or handed it
        // back, and not only who they picked.
        accountManagerSource: client.accountManagerSource ?? null,
        tamUserId: client.tamUserId ?? null,
      },
    });
    return res.json({ client });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- our own company --------------------------------------------------------
//
// It is a clients row, so every client-page feature works on it, and
// it is excluded from every list, count, picker and import (migration
// 040). That leaves it unreachable by browsing, which is the point:
// it is reached by asking for it, here.
//
// Above /:id deliberately. These two must be matched before a single
// segment is taken for an id.

router.get('/self', can('clients:view'), async (req, res, next) => {
  try {
    const client = await clientStore.findSelf(req.user.tenantId);
    await req.audit({
      action: Actions.CLIENT_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: client?.id ?? null,
      detail: { self: true, exists: Boolean(client) },
    });
    // Absent is not empty. A tenant with no self row yet gets null and
    // a screen that says so, not a blank company.
    return res.json({ client });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/self', can('clients:add'), async (req, res, next) => {
  try {
    const existing = await clientStore.findSelf(req.user.tenantId);
    if (existing) return res.json({ client: existing, created: false });

    // Named after the tenant, by the same function provisioning uses,
    // so a tenant created by hand and a tenant created by signup end
    // up with the same thing.
    const client = await ensureSelf(req.user.tenantId);
    await req.audit({
      action: Actions.SELF_CREATED,
      outcome: 'ok',
      objectType: 'client',
      objectId: client.id,
      detail: { name: client.name },
    });
    return res.status(201).json({ client, created: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- who a client is in Halo ------------------------------------------------
//
// Glyn, 26/11/2026: "someone might add a client manually and link later
// when they move to HaloPSA."
//
// So this is not a feature of our own company, it is a feature of a
// client. A client documented here before the PSA record exists has to
// be able to become that record later, or VersionFour ends up with two
// rows for one business and a technician reading whichever they found.
//
// The link is typed, never matched. Somebody picks the Halo client, we
// confirm it exists, and the id is written down against a version. See
// migration 041 for why the matcher is never allowed to do this.

// Not under /:id: the search is the same search whoever is asking, and
// it is the one place that reaches past the import filter, because the
// record somebody is looking for is often outside it.
router.get('/halo/candidates', can('clients:setup'), async (req, res, next) => {
  try {
    const term = String(req.query.q ?? '').trim();
    if (term.length < 2) return res.json({ candidates: [], searched: false });

    const [connector, settings] = await Promise.all([
      getHaloConnector(req.user.tenantId),
      importService.getFilter(req.user.tenantId),
    ]);
    const found = await connector.searchClients(term);

    // Whether the import would bring anything in for this one is the
    // server's call, not the browser's, and it is the difference
    // between a link that pulls and a link that only points.
    const chosen = settings.filter.topLevelIds ?? [];
    const candidates = found.map((row) => ({
      ...row,
      inFilter: row.topLevelId !== null && chosen.includes(row.topLevelId),
    }));

    // Log what was fetched and how many, never what came back.
    console.log(`[clients] halo candidate search returned ${candidates.length}`);
    return res.json({ candidates, searched: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/:id/halo', can('clients:setup'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'The version is missing' });
    }
    const haloId = Number.parseInt(req.body?.haloId, 10);
    if (!Number.isFinite(haloId) || haloId <= 0) {
      return res.status(400).json({ error: 'Choose a Halo client' });
    }

    // Confirmed against Halo before it is written down. An id typed
    // into a box is a guess until somebody has asked whether it is
    // there, and this one decides whose people arrive under this name.
    const connector = await getHaloConnector(req.user.tenantId);
    let found = null;
    try {
      found = await connector.getClient(haloId);
    } catch (err) {
      // Halo saying "no such client" is an answer. Halo not answering
      // is not, and the difference decides whether this is the
      // person's mistake or ours. Either way nothing is written.
      if (err.name !== 'HaloError' || err.status !== 404) {
        return res.status(502).json({
          error: `Halo could not be asked about client ${haloId}, so nothing was changed`,
        });
      }
    }
    if (!found) return res.status(400).json({ error: `Halo has no client ${haloId}` });

    const updated = await clientStore.setHaloLink(req.user.tenantId, client.id, haloId, version);
    await req.audit({
      action: client.isSelf ? Actions.SELF_HALO_LINKED : Actions.CLIENT_HALO_LINKED,
      outcome: 'ok',
      objectType: 'client',
      objectId: updated.id,
      detail: {
        haloId,
        haloName: found.name,
        previousHaloId: client.haloId ?? null,
        self: client.isSelf === true,
        // Worth recording: a hand made client joining the import is the
        // moment its name stops being ours.
        wasHandWritten: client.source !== 'halo',
      },
    });
    return res.json({ client: updated, halo: found });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/halo', can('clients:setup'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    const version = Number.parseInt(req.query?.version, 10);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ error: 'The version is missing' });
    }

    const updated = await clientStore.setHaloLink(req.user.tenantId, client.id, null, version);
    await req.audit({
      action: client.isSelf ? Actions.SELF_HALO_UNLINKED : Actions.CLIENT_HALO_UNLINKED,
      outcome: 'ok',
      objectType: 'client',
      objectId: updated.id,
      detail: { previousHaloId: client.haloId ?? null, self: client.isSelf === true },
    });
    return res.json({ client: updated });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', can('clients:view'), async (req, res, next) => {
  try {
    const client = await clientStore.findById(req.user.tenantId, req.params.id);
    // A record belonging to a client the user cannot see returns the same
    // 404 as one that does not exist.
    if (!client) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, client.id, { objectType: 'client' })) return undefined;

    await req.audit({
      action: Actions.CLIENT_READ,
      outcome: 'ok',
      objectType: 'client',
      objectId: client.id,
      clientId: client.id,
      detail: { name: client.name },
    });

    const [sites, assets, halo, plans, connectors, allFields] = await Promise.all([
      siteStore.listForClient(req.user.tenantId, client.id),
      // Archived too. An asset archived when a client was offboarded still
      // has documents and links hanging off it, and a screen that cannot
      // show it reads as though it was deleted. The filter on the page
      // decides what is on show; the server does not decide it is gone.
      assetStore.listForClient(req.user.tenantId, client.id, { includeArchived: true }),
      connectorStore.findForDisplay(req.user.tenantId, 'psa', 'halo').catch(() => null),
      // The header names the plan wherever you are on the client, so it
      // comes with the client rather than only when the Plan section is
      // opened.
      planStore.listClientPlans(req.user.tenantId, client.id),
      // Every credential row, so the Integrations section can tell a
      // connector nobody set up apart from one nothing reads from yet.
      connectorStore.listForDisplay(req.user.tenantId).catch(() => []),
      // Every type's fields in one call rather than one call per type,
      // which is what this store method exists for.
      assetFieldStore.listAll(req.user.tenantId),
    ]);

    const byType = new Map();
    for (const field of allFields) {
      if (!byType.has(field.assetTypeId)) byType.set(field.assetTypeId, []);
      byType.get(field.assetTypeId).push(field);
    }

    // Links back into whoever's Halo is connected, built here so the
    // browser never has to know how a Halo URL is shaped.
    const haloBase = halo?.config?.url ?? null;
    const withHalo = { ...client, haloUrl: clientUrl(haloBase, client.haloId) };

    return res.json({
      client: withHalo,
      plans,
      // Which outside systems know about this client. Built here, because
      // the browser must never decide what counts as connected.
      integrations: describeClientIntegrations({
        catalogue: CATALOGUE, configured: connectors, client: withHalo,
      }),
      // The address is stored as jsonb. Formatted here with the same
      // function the import uses, so one comma rule serves both.
      sites: sites.map((site) => ({
        ...site,
        addressLine: formatAddress(site.address),
        haloUrl: siteUrl(haloBase, site.haloClientId ?? client.haloId, site.haloId),
      })),
      // What a list of one type is worth showing beyond the name, and
      // the value for each, decided here.
      //
      // Hand written beats imported is one rule and lives in one place,
      // so the browser is given the answer rather than the two columns
      // and a copy of how to choose between them.
      assetColumns: Object.fromEntries(
        [...byType].map(([typeId, fields]) => [typeId, listColumns(fields).map((f) => ({
          key: f.key, label: f.label, fieldType: f.fieldType,
        }))]),
      ),
      assets: assets.map((asset) => ({
        ...asset,
        haloUrl: assetUrl(haloBase, asset.haloId),
        // Only the few a list draws. The whole field set is on the
        // record, one click away, and sending it per asset would send
        // a client's entire documentation to draw a table.
        columnValues: Object.fromEntries(
          listColumns(byType.get(asset.assetTypeId) ?? []).map((field) => {
            const from = resolveFieldValue(field, {
              typed: asset.fields ?? {},
              imported: asset.importedFields ?? {},
            });
            return [field.key, { value: from.value, origin: from.origin }];
          }),
        ),
      })),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- import ----------------------------------------------------------------

router.get('/import/filter', can('clients:setup'), async (req, res, next) => {
  try {
    return res.json(await importService.getFilter(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/import/filter', can('clients:setup'), async (req, res, next) => {
  try {
    const saved = await importService.saveFilter(req.user.tenantId, req.body?.filter, {
      version: req.body?.version ?? null,
    });
    await req.audit({
      action: Actions.CLIENT_FILTER_CHANGED,
      outcome: 'ok',
      objectType: 'client_import',
      detail: { topLevelIds: saved.filter.topLevelIds, includeInactive: saved.filter.includeInactive },
    });
    return res.json(saved);
  } catch (err) {
    return handle(err, res, next);
  }
});

// The ten top levels, read live from Halo, so the filter editor shows names
// rather than bare ids and cannot drift from what Halo actually has.
router.get('/import/options', can('clients:setup'), async (req, res, next) => {
  try {
    // The source matters: derived from clients means only top levels that
    // have at least one client, which the screen says rather than implying
    // it has the full list.
    return res.json(await importService.listFilterOptions(req.user.tenantId));
  } catch (err) {
    return handle(err, res, next);
  }
});

// Writes nothing. This is what a person looks at before anything happens.
router.post('/import/preview', can('clients:setup'), async (req, res, next) => {
  try {
    return res.json(await importService.preview(req, req.user.tenantId, {
      filter: req.body?.filter ?? null,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/import/apply', can('clients:setup'), async (req, res, next) => {
  try {
    return res.json(await importService.apply(req, req.user.tenantId, {
      filter: req.body?.filter ?? null,
      actorUserId: req.user.id,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- lifecycle -------------------------------------------------------------

// Archive is a human action. A sync never does this.
router.post('/:id/archive', can('clients:delete'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;

    const client = await clientStore.archive(req.user.tenantId, req.params.id, version, req.user.id);
    await req.audit({
      action: Actions.CLIENT_ARCHIVED,
      outcome: 'ok',
      objectType: 'client',
      objectId: client.id,
      clientId: client.id,
      detail: { name: client.name },
    });
    return res.json({ client });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/:id/unarchive', can('clients:delete'), async (req, res, next) => {
  try {
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });
    if (await refuse(req, res, req.params.id, { objectType: 'client' })) return undefined;

    const client = await clientStore.unarchive(req.user.tenantId, req.params.id, version);
    await req.audit({
      action: Actions.CLIENT_UNARCHIVED,
      outcome: 'ok',
      objectType: 'client',
      objectId: client.id,
      clientId: client.id,
      detail: { name: client.name, status: client.status },
    });
    return res.json({ client });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Separate, explicitly confirmed, and only once a client is archived. Still
// not a hard delete: deleted_at, so the trail survives.
router.delete('/:id', can('clients:delete'), async (req, res, next) => {
  try {
    const tenantId = req.user.tenantId;
    const version = Number.parseInt(req.body?.version, 10);
    if (!Number.isFinite(version)) return res.status(400).json({ error: 'version is required' });

    const current = await clientStore.findById(tenantId, req.params.id);
    if (!current) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, current.id, { objectType: 'client' })) return undefined;

    // The ordering matters: inactive, then archived by a person, then and
    // only then deleted.
    if (current.status !== 'archived') {
      return res.status(400).json({
        error: 'Archive this client first. Delete is only available once it is fully offboarded.',
      });
    }
    // Typing the name is the confirmation. The server checks it, because a
    // computed value from the client is not trusted.
    if (String(req.body?.confirmName ?? '').trim() !== current.name) {
      return res.status(400).json({ error: 'Type the client name exactly to confirm' });
    }

    await clientStore.softDelete(tenantId, current.id, version);
    await req.audit({
      action: Actions.CLIENT_DELETED,
      outcome: 'ok',
      objectType: 'client',
      objectId: current.id,
      clientId: current.id,
      detail: { name: current.name, haloId: current.haloId },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
