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
import { matchRegistrar } from '../domain/registrarMatch.js';
import * as assetStore from '../stores/assetStore.js';
import { Actions } from '../audit/auditService.js';

// Which asset types count as a domain. The same two the EasyDMARC join
// uses, deliberately: one idea of what a documented domain is, or a domain
// appears on one screen and not the other and nobody knows which is right.
const DOMAIN_TYPE_KEYS = Object.freeze(['domain', 'website']);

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
