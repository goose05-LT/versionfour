// One site. Thin routes; the rules live in domain/sites.js.
//
// A site page is mostly a question of scope: what is this site's, and
// what is the client's with no site named. That split is pure and
// tested, so this file only fetches and hands over.

import express from 'express';

import * as siteStore from '../stores/siteStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as contactStore from '../stores/contactStore.js';
import * as networkStore from '../stores/networkStore.js';
import * as documentStore from '../stores/documentStore.js';
import * as assetStore from '../stores/assetStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import { splitBySite, addressState } from '../domain/sites.js';
import { describe as describeNetwork } from '../domain/networks.js';
import { describeSource } from '../domain/provenance.js';
import { formatAddress } from '../domain/siteImport.js';
import { siteUrl } from '../domain/haloLinks.js';
import { addSection, setSection, removeSection, bodyForStorage } from '../domain/documents.js';
import { requireAuth } from '../auth/guards.js';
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

// A site belonging to a client the user cannot see returns the same 404
// as one that does not exist. Hiding is not access control, so this runs
// on every read rather than only on the list.
async function loadSite(req, res) {
  const site = await siteStore.findById(req.user.tenantId, req.params.id);
  if (!site) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  const client = await clientStore.findById(req.user.tenantId, site.clientId);
  if (!client) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  // Every route in this file goes through here, so the entitlement
  // check does too. A site belonging to a client the person cannot see
  // returns the same 404 as one that does not exist.
  if (await refuse(req, res, client.id, { objectType: 'site', objectId: site.id })) return null;
  return { site, client };
}

// The Halo base URL, so a link back into Halo is built here rather than
// in the browser. Masked config is enough: the URL is not the secret.
async function haloBase(tenantId) {
  const saved = await connectorStore.findForDisplay(tenantId, 'psa', 'halo').catch(() => null);
  return saved?.config?.url ?? null;
}

router.get('/:id', async (req, res, next) => {
  try {
    const loaded = await loadSite(req, res);
    if (!loaded) return undefined;
    const { site, client } = loaded;
    const tenantId = req.user.tenantId;

    // The whole client's, then split. Fetching only this site's would
    // lose the third pile, and the third pile is the honest one: a
    // network nobody filed to a site is not this site's and is not
    // nothing.
    const [contacts, networks, documents, assets, base] = await Promise.all([
      contactStore.listForClient(tenantId, client.id),
      networkStore.listForClient(tenantId, client.id),
      documentStore.listForClient(tenantId, client.id),
      assetStore.listForClient(tenantId, client.id),
      haloBase(tenantId),
    ]);

    // Enriched the same way the networks and documents screens do it,
    // so a row reads identically wherever somebody meets it, and the
    // browser never works out provenance for itself.
    const now = new Date();
    const withState = networks.map((network) => ({
      ...network,
      state: describeNetwork(network, { systemName: network.systemName }, now),
    }));
    const withSource = documents.map((document) => ({
      ...document,
      origin: describeSource({
        source: document.source,
        systemName: document.systemName,
        lastFetchedAt: document.lastFetchedAt,
      }, now),
    }));

    await req.audit({
      action: Actions.CLIENT_READ,
      outcome: 'ok',
      objectType: 'site',
      objectId: site.id,
      clientId: client.id,
      detail: { site: site.name },
    });

    return res.json({
      site: {
        ...site,
        addressLine: formatAddress(site.address),
        addressState: addressState(site),
        haloUrl: siteUrl(base, site.haloClientId ?? client.haloId, site.haloId),
      },
      client: { id: client.id, name: client.name },
      contacts: splitBySite(contacts, site.id),
      networks: splitBySite(withState, site.id),
      documents: splitBySite(withSource, site.id),
      assets: splitBySite(assets, site.id),
    });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- what somebody here typed about this site --------------------------------
//
// Sections, the same shape documents use, through the same normaliser.
// Only the body: the name, address and phone are Halo's and are not
// editable here, so an import never has to resolve a conflict it could
// have avoided.

async function saveBody(req, res, nextBody) {
  const { version } = req.body ?? {};
  if (!Number.isInteger(version)) {
    res.status(400).json({ error: 'version is required' });
    return null;
  }
  const loaded = await loadSite(req, res);
  if (!loaded) return null;

  const body = bodyForStorage(nextBody(loaded.site.body));
  const site = await siteStore.updateBody(req.user.tenantId, req.params.id, body, version);

  await req.audit({
    action: Actions.SITE_NOTES_CHANGED,
    outcome: 'ok',
    objectType: 'site',
    objectId: site.id,
    clientId: site.clientId,
    // What changed, not what it says. A site note can hold anything.
    detail: { sections: body.sections.length },
  });
  return site;
}

router.post('/:id/sections', async (req, res, next) => {
  try {
    const site = await saveBody(req, res, (body) => addSection(body, req.body?.title));
    return site ? res.status(201).json({ site }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id/sections/:key', async (req, res, next) => {
  try {
    const site = await saveBody(req, res, (body) => setSection(body, req.params.key, {
      title: req.body?.title,
      text: req.body?.text,
    }));
    return site ? res.json({ site }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id/sections/:key', async (req, res, next) => {
  try {
    const site = await saveBody(req, res, (body) => removeSection(body, req.params.key));
    return site ? res.json({ site }) : undefined;
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
