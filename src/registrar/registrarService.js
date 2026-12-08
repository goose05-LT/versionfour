// What the registrar holds, lined up against what VersionFour documents.
//
// Read only, and a preview rather than an import. Nothing here writes a
// domain, a certificate or a client link. It fetches, joins and reports,
// so that a person can look at the join before anything is created from
// it. The import is a separate decision and a separate screen.
//
// Glyn, 08/12/2026: "Ideally we would map clients, and then SSL
// certificates and domains would auto sync to the client. Unknown domains
// would need to be mapped as synergy I dont think breaks into clients."
//
// He was right. Synergy has no client, no sub-account, no customer: one
// flat reseller account. So "map clients" cannot mean mapping a Synergy
// customer to a VersionFour client, because there is nothing on their side
// to map. It means matching on the domain name, against domain assets that
// already belong to a client here, and asking a person about the rest.
//
// The vendor call is best effort. A Synergy outage must not take a screen
// down; it makes the screen say it could not reach Synergy, which is a
// different thing from Synergy having nothing.

import { getSynergyConnector } from '../connectors/index.js';
import { certificateStage } from '../connectors/synergy/synergyConnector.js';
import { matchRegistrar, domainKey, indexDomainAssets, planAdoption } from '../domain/registrarMatch.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as clientStore from '../stores/clientStore.js';
import { Actions } from '../audit/auditService.js';

// Which asset types count as a domain. The same two the EasyDMARC join
// uses, deliberately: one idea of what a documented domain is, or a domain
// appears on one screen and not the other and nobody knows which is right.
const DOMAIN_TYPE_KEYS = Object.freeze(['domain', 'website']);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function notFound(message) {
  const err = new Error(message);
  err.status = 404;
  return err;
}

export async function preview(req, tenantId, { access = null } = {}) {
  // Ours first, so that a Synergy failure still leaves something true to
  // say: how many domains we document, and that we could not reach them.
  const assets = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);

  let domains = [];
  let certificates = [];
  let reached = false;
  let error = null;
  const fetchedAt = new Date().toISOString();

  try {
    const connector = await getSynergyConnector(tenantId);
    // Sequential rather than in parallel. Synergy publish no rate limit,
    // the client holds a modest one of ours, and a documentation read is
    // never urgent enough to be worth two concurrent runs at somebody
    // else's registrar.
    domains = await connector.listDomains();
    certificates = await connector.listCertificates();
    reached = true;
  } catch (err) {
    error = { message: err.message, detail: err.detail ?? null };
  }

  // A reissued certificate still reads as issued, so counting them all
  // would put three certificates on one host. The connector owns what
  // each stage means; this only asks, and reports the tally rather than
  // one number, because "90 of these were replaced" is the explanation
  // for why 105 certificates became 10.
  const stages = { live: [], pending: [], replaced: [], expired: [], gone: [] };
  for (const cert of certificates) {
    const stage = certificateStage(cert);
    (stages[stage] ?? stages.gone).push(cert);
  }
  const live = stages.live;

  const match = matchRegistrar({
    assets: assets.map((a) => ({
      id: a.id,
      name: a.name,
      clientId: a.clientId,
      clientName: a.clientName,
      status: a.status,
      source: a.source,
    })),
    domains,
    certificates: live,
  });

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_READ,
    outcome: reached ? 'ok' : 'error',
    objectType: 'registrar',
    objectId: 'synergy',
    // What was fetched and how many, never what came back. A Synergy
    // response carries every domain Lindentech hold for anybody.
    detail: {
      reached,
      domains: domains.length,
      certificates: certificates.length,
      matched: match.counts.domainsMatched,
    },
  });

  return {
    provider: 'synergy',
    providerLabel: 'Synergy Wholesale',
    // Absent is not empty. "We could not reach Synergy" and "Synergy hold
    // no domains" are opposite facts and must never render the same.
    reached,
    error,
    fetchedAt,
    // Not one number. "105 certificates, 90 of them already replaced"
    // is the explanation for why the screen shows ten, and without it
    // the screen looks like it lost ninety.
    certificateStages: {
      live: stages.live.length,
      pending: stages.pending.length,
      replaced: stages.replaced.length,
      expired: stages.expired.length,
      gone: stages.gone.length,
      all: certificates.length,
    },
    // Ordered and not issued. Somebody is waiting on these, so they
    // are carried rather than counted and dropped.
    pendingCertificates: stages.pending.map((c) => ({
      externalId: c.externalId, commonName: c.commonName, status: c.status,
      orderedOn: c.orderedOn,
    })),
    domainTypeKeys: [...DOMAIN_TYPE_KEYS],
    ...match,
  };
}

// --- writing a domain down ---------------------------------------------------
//
// Glyn, 08/12/2026: "a domain should be mapped to a client. Now, if a
// domain is not in synergy we can still add manually. If that domain
// exists against a client I imagine it would suggest any ssl with that
// domain to automatically map to the client, make sense?"
//
// It does, and it is already how the join works, because the join runs
// against domain assets and does not care where an asset came from. So
// this writes nothing about certificates at all. It writes one domain
// asset against one client, and the certificate follows on the next read
// because its subject lands on that domain. There is no mapping table and
// there should never be one: a second place that says whose a domain is
// is a second place that can disagree with the first.
//
// Three guards, two of them taken from the EasyDMARC adopt path because
// they were right there.
//
//   the name is never taken from the request. It is looked up in what
//   Synergy actually returned, so nobody can post a string and have an
//   asset made from it, and so the asset is named what Synergy calls it
//
//   a domain already documented is refused, not duplicated. Two assets
//   for one name across two clients is the tie that makes the matcher
//   refuse to say whose a certificate is, so creating one here would
//   break the very thing this exists to feed
//
//   the client has to be one the person may see, and a client they may
//   not see returns the same 404 as one that does not exist

export async function adoptDomains(req, tenantId, { clientId, names = [], access = null } = {}) {
  const wanted = [...new Set(names.map((n) => domainKey(n)).filter(Boolean))];
  if (!clientId) throw badRequest('A client is needed.');
  if (wanted.length === 0) throw badRequest('No domain names were given.');

  const client = await clientStore.findById(tenantId, clientId);
  if (!client) throw notFound('No such client.');

  const type = await assetTypeStore.findTypeByKey(tenantId, 'domain');
  if (!type) {
    throw badRequest('There is no Domain asset type. Admin, Assets is where types are added.');
  }

  // Fetched rather than trusted. This is the same read the preview makes,
  // and it is made again here on purpose: the browser may have been
  // looking at a list from an hour ago, and a domain that has left the
  // account since is not one to write down as held.
  const connector = await getSynergyConnector(tenantId);
  const held = await connector.listDomains();
  const heldByKey = new Map();
  for (const row of held) {
    const key = domainKey(row.name);
    if (key && !heldByKey.has(key)) heldByKey.set(key, row);
  }

  const existing = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);
  const { byKey } = indexDomainAssets(existing.map((a) => ({
    id: a.id, name: a.name, clientId: a.clientId, clientName: a.clientName,
  })));

  // The decision is made in one pure place, then carried out here.
  const { toCreate, skipped } = planAdoption({ wanted, heldByKey, byKey });

  const created = [];
  for (const { key, name } of toCreate) {
    const asset = await assetStore.createFromSource(tenantId, {
      clientId,
      name,
      assetTypeId: type.id,
      source: 'synergy',
      sourceTypeName: 'Domain',
    });
    created.push({ key, assetId: asset.id, name: asset.name });

    await req.audit({
      tenantId,
      action: Actions.ASSET_CREATED,
      outcome: 'ok',
      objectType: 'asset',
      objectId: asset.id,
      clientId,
      detail: { source: 'synergy', name },
    });
  }
  return {
    clientId,
    clientName: client.name,
    created,
    skipped,
    counts: { created: created.length, skipped: skipped.length },
  };
}
