// What a client is actually protected by, and the joining that makes it
// answerable.
//
// Three jobs, in the order they have to happen, and they are the same
// three whichever vendor is answering:
//
//   1. join each client to an organisation over there   (matching)
//   2. say which of their products answers which feature (mapping)
//   3. read what they say and store it                   (sync)
//
// Two sources today. Huntress reports whether a product is active for
// an organisation; EasyDMARC reports whether a client's sending domains
// are published at enforcement. They answer different plan features and
// neither may answer the other's.
//
// The rules live in domain/clientLinks.js, domain/huntressCoverage.js
// and domain/domainAuthentication.js so they are testable without a
// database or a vendor. This orchestrates.

import * as clientStore from '../stores/clientStore.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as clientLinkStore from '../stores/clientLinkStore.js';
import * as featureSourceStore from '../stores/featureSourceStore.js';
import * as huntressStore from '../stores/huntressStore.js';
import * as domainAuthStore from '../stores/domainAuthStore.js';
import * as planService from '../plans/planService.js';
import * as securityStore from '../stores/securityStore.js';
import {
  CLIENT_RESPONSES, CLIENT_RESPONSE_KEYS, RESPONSIBILITIES, RESPONSIBILITY_KEYS,
  buildAreas, summarise, unfiled,
} from '../domain/securityPosture.js';
import * as planStore from '../stores/planStore.js';
import * as standardStore from '../stores/standardStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import { getHuntressConnector, getEasyDmarcConnector } from '../connectors/index.js';
import { matchOrganisations, acceptableProposals, sentenceFor as linkSentence } from '../domain/clientLinks.js';
import { matchDomains, normaliseDomain } from '../domain/domainMatch.js';
import * as huntress from '../domain/huntressCoverage.js';
import { QUIET_AFTER_DAYS, agentFrom, groupByOrganisation, matchAgents } from '../domain/huntressAgents.js';
import * as easydmarc from '../domain/domainAuthentication.js';
import { groupRows, readingFrom } from '../domain/domainAuthentication.js';
import { Actions } from '../audit/auditService.js';

// App Service gives a request 230 seconds. Both syncs are one request
// per joined client at 60 a minute, so past about 150 clients neither
// finishes inside one. Rather than guess, they read oldest first until
// the budget is gone and say how many are left; the next run continues
// where the last one stopped.
const DEFAULT_BUDGET_MS = 170_000;

// One entry per vendor that can answer a Security row. Adding a third
// is this object plus a domain module, not a new screen.
const SOURCES = Object.freeze({
  huntress: {
    key: 'huntress',
    label: 'Huntress',
    // What a client is joined to over there. An organisation in
    // Huntress is a client. In EasyDMARC it is not, so the word is
    // carried rather than assumed and the screens use it.
    noun: 'organisations',
    listJoinable: async (connector) => (await connector.listOrganisations())
      .map((o) => ({ id: o.id, name: o.name })),
    products: huntress.PRODUCTS,
    connector: getHuntressConnector,
    store: huntressStore,
    sentenceFor: huntress.sentenceFor,
    // The two modules take their reading under different names,
    // because they are different readings. Normalised here rather than
    // bent to match in the domain, where the names mean something.
    coverageFor: ({ sourceKey, reading, linked }) =>
      huntress.coverageFor({ sourceKey, coverage: reading, linked }),
  },
  easydmarc: {
    key: 'easydmarc',
    label: 'EasyDMARC',
    // Lindentech's EasyDMARC holds two organisations, both its own,
    // with every client's domains underneath them in a domain group
    // named after the client. So the group is the client.
    noun: 'domain groups',
    listJoinable: async (connector) => (await connector.listGroups()).groups
      .map((g) => ({ id: g.id, name: g.name, context: g.orgName })),
    products: easydmarc.PRODUCTS,
    connector: getEasyDmarcConnector,
    store: domainAuthStore,
    sentenceFor: easydmarc.sentenceFor,
    coverageFor: ({ sourceKey, reading, linked }) =>
      easydmarc.coverageFor({ sourceKey, reading, linked }),
  },
});

export const SOURCE_KEYS = Object.freeze(Object.keys(SOURCES));

// Kept for the callers that predate there being two.
export const SOURCE = 'huntress';

function auditWith(auditor) {
  if (typeof auditor === 'function') return auditor;
  if (typeof auditor?.audit === 'function') return (entry) => auditor.audit(entry);
  return async () => {};
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function sourceFor(key) {
  const source = SOURCES[String(key ?? '').trim()];
  if (!source) throw badRequest('That is not a system this reads security from.');
  return source;
}

// --- matching ------------------------------------------------------------

// A vendor's organisation list, live, against our clients. One or two
// requests, so this is cheap enough to be a page load.
export async function matchingView(auditor, tenantId, sourceKey) {
  const source = sourceFor(sourceKey);
  const audit = auditWith(auditor);
  const connector = await source.connector(tenantId);

  const [organisations, clients, links] = await Promise.all([
    source.listJoinable(connector),
    clientStore.list(tenantId, { limit: 5000, includeArchived: true }),
    clientLinkStore.listForSource(tenantId, source.key),
  ]);

  // Reading the vendor's own list is a read of the vendor, not of a
  // client, and is recorded as its own thing. How many, never what.
  await audit({
    tenantId,
    action: Actions.CLIENT_SOURCE_LISTED,
    outcome: 'ok',
    objectType: source.key,
    detail: { source: source.key, organisations: organisations.length },
  });

  const result = matchOrganisations({
    organisations: organisations.map((org) => ({ id: org.id, name: org.name })),
    clients: clients.map((c) => ({ id: c.id, name: c.name, status: c.status })),
    links,
  });

  // Noting that the vendor still has these ids. Never a delete: a short
  // list from a half failed call must not unjoin forty clients.
  await clientLinkStore.markSeen(tenantId, source.key, organisations.map((o) => o.id));

  // Where a group came from, for the screen. Two organisations can
  // hold a group of the same name, and a row that cannot say which is
  // a row nobody can act on.
  const contextById = new Map(organisations.map((o) => [String(o.id), o.context ?? null]));

  return {
    source: source.key,
    label: source.label,
    noun: source.noun,
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      context: contextById.get(String(row.externalId)) ?? null,
      sentence: linkSentence(row.state, row.reason),
    })),
  };
}

export async function linkClient(auditor, tenantId, sourceKey, { clientId, externalId, externalName, userId }) {
  const source = sourceFor(sourceKey);
  const audit = auditWith(auditor);
  if (!clientId || !externalId) throw badRequest('A client and an organisation are both needed.');

  let link;
  try {
    link = await clientLinkStore.link(tenantId, {
      clientId, source: source.key, externalId, externalName,
      matchedBy: 'person', confirmedBy: userId ?? null,
    });
  } catch (err) {
    // The other unique index. Two clients joined to one organisation
    // would put one client's security posture on another client's page,
    // which is the worst single thing this product could do, so it is a
    // refusal with a sentence rather than a 500.
    if (err.code === '23505') {
      throw badRequest(`That ${source.label} organisation is already joined to another client. Unjoin it there first.`);
    }
    throw err;
  }

  await audit({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: 'client',
    objectId: clientId,
    detail: { source: source.key, externalId: String(externalId) },
  });
  return link;
}

export async function unlinkClient(auditor, tenantId, sourceKey, clientId) {
  const source = sourceFor(sourceKey);
  const audit = auditWith(auditor);

  const removed = await clientLinkStore.unlink(tenantId, clientId, source.key);
  // A reading taken about an organisation this client is no longer
  // joined to must not keep answering for them.
  const forgotten = await source.store.forget(tenantId, clientId);

  await audit({
    tenantId,
    action: Actions.CLIENT_UNLINKED,
    outcome: removed > 0 ? 'ok' : 'noop',
    objectType: 'client',
    objectId: clientId,
    detail: { source: source.key, readingForgotten: forgotten },
  });
  return { removed, forgotten };
}

// The "accept the obvious ones" button. Only unambiguous proposals, and
// they are recorded as matched by name rather than by a person, because
// nobody looked at them one at a time and the screen should keep saying
// so.
export async function acceptProposals(auditor, tenantId, sourceKey) {
  const source = sourceFor(sourceKey);
  const audit = auditWith(auditor);

  const view = await matchingView(auditor, tenantId, source.key);
  const proposals = acceptableProposals(view);
  if (proposals.length === 0) return { linked: 0, refused: [] };

  const result = await clientLinkStore.linkMany(tenantId, source.key, proposals, { matchedBy: 'name' });

  await audit({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: source.key,
    detail: { source: source.key, matchedBy: 'name', linked: result.linked, refused: result.refused.length },
  });
  return result;
}

export async function confirmLink(auditor, tenantId, sourceKey, clientId, userId) {
  const source = sourceFor(sourceKey);
  const link = await clientLinkStore.confirm(tenantId, clientId, source.key, userId);
  if (!link) throw badRequest(`That client is not joined to ${source.label}.`);

  await auditWith(auditor)({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: 'client',
    objectId: clientId,
    detail: { source: source.key, confirmed: true },
  });
  return link;
}

// --- mapping -------------------------------------------------------------

// Which vendor product answers which plan feature, across every source.
// Without it the Security section says nobody has said rather than
// guessing from a name.
export async function mappingView(tenantId) {
  const [all, groups, mappings] = await Promise.all([
    planStore.listFeatures(tenantId),
    planStore.listGroups(tenantId),
    featureSourceStore.listAll(tenantId),
  ]);

  const securityGroupId = groups.find((g) => g.domainKey === 'security')?.id ?? null;

  const byPair = new Map(mappings.map((row) => [`${row.source}:${row.sourceKey}`, row]));

  const features = all
    .map((f) => ({
      id: f.id,
      name: f.name,
      groupId: f.groupId ?? null,
      groupName: f.groupName ?? null,
      // The security ones first, because they are what somebody opening
      // this screen is looking for. Everything else is still offered:
      // which feature a product answers is their decision, not ours.
      security: securityGroupId !== null && String(f.groupId) === String(securityGroupId),
    }))
    .sort((a, b) => (Number(b.security) - Number(a.security))
      || (a.groupName ?? '').localeCompare(b.groupName ?? '')
      || a.name.localeCompare(b.name));

  // Which feature each vendor product answers, and which vendor each
  // feature is answered by. The second is what stops the screen
  // offering a feature Huntress already has.
  const takenBy = new Map(mappings.map((row) => [String(row.featureId), row.source]));

  const products = [];
  for (const source of Object.values(SOURCES)) {
    for (const product of source.products) {
      const mapped = byPair.get(`${source.key}:${product.key}`) ?? null;
      const feature = mapped
        ? features.find((f) => String(f.id) === String(mapped.featureId)) ?? null
        : null;
      products.push({
        ...product,
        source: source.key,
        sourceLabel: source.label,
        featureId: mapped?.featureId ?? null,
        featureName: feature?.name ?? null,
      });
    }
  }

  return {
    products,
    features: features.map((f) => ({
      ...f,
      // Named so the screen can say a feature is spoken for rather than
      // letting somebody set it twice and wonder which won.
      takenBy: takenBy.get(String(f.id)) ?? null,
    })),
  };
}

// `source` is the vendor ('huntress'), `productKey` is their own word
// for the thing ('edr'). Two different identifiers that both used to be
// called sourceKey, which is exactly how they get swapped.
export async function setFeatureSource(auditor, tenantId, { source: vendor, productKey, featureId, userId }) {
  const source = sourceFor(vendor);
  if (!source.products.some((p) => p.key === productKey)) {
    throw badRequest(`That is not a ${source.label} product this reads.`);
  }
  if (!featureId) throw badRequest('A feature is needed.');

  const row = await featureSourceStore.setSource(tenantId, {
    featureId, source: source.key, sourceKey: productKey, createdBy: userId ?? null,
  });
  await auditWith(auditor)({
    tenantId,
    action: Actions.FEATURE_SOURCE_MAPPED,
    outcome: 'ok',
    objectType: 'plan_feature',
    objectId: featureId,
    detail: { source: source.key, sourceKey: productKey },
  });
  return row;
}

export async function clearFeatureSource(auditor, tenantId, featureId) {
  const removed = await featureSourceStore.clearAllForFeature(tenantId, featureId);
  await auditWith(auditor)({
    tenantId,
    action: Actions.FEATURE_SOURCE_UNMAPPED,
    outcome: removed > 0 ? 'ok' : 'noop',
    objectType: 'plan_feature',
    objectId: featureId,
    detail: { removed },
  });
  return { removed };
}

// --- the syncs -----------------------------------------------------------

// Oldest first, until the budget is gone. A client nobody has ever read
// comes before one read last night, so a run that cannot finish still
// makes progress on the ones most in need of it.
function oldestFirst(entries, readAt) {
  return [...entries].sort((a, b) => {
    const left = readAt.get(String(a.link.clientId));
    const right = readAt.get(String(b.link.clientId));
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    return new Date(left) - new Date(right);
  });
}

// Huntress. Two passes, because there are two calls and they answer two
// different questions. The summary pass is one or two requests and
// covers every joined client; the detail pass is one request per client
// and is the only one that can say whether a product is on.
export async function syncCoverage(tenantId, { auditor = null, budgetMs = DEFAULT_BUDGET_MS, log = null } = {}) {
  const started = Date.now();
  const connector = await getHuntressConnector(tenantId);

  const [organisations, links] = await Promise.all([
    connector.listOrganisations(),
    clientLinkStore.listForSource(tenantId, 'huntress'),
  ]);

  const orgById = new Map(organisations.map((org) => [String(org.id), org]));
  await clientLinkStore.markSeen(tenantId, 'huntress', organisations.map((o) => o.id));

  const detail = {
    organisations: organisations.length,
    joined: links.length,
    summaries: 0, usages: 0, missing: 0, failed: 0, remaining: 0,
  };

  const live = [];
  for (const link of links) {
    const org = orgById.get(String(link.externalId));
    if (!org) {
      detail.missing += 1;
      await huntressStore.recordError(
        tenantId, link.clientId,
        'Huntress no longer reports the organisation this client is joined to.',
      );
      continue;
    }
    await huntressStore.recordSummary(tenantId, {
      clientId: link.clientId, orgId: org.id, orgName: org.name, summary: org.summary,
    });
    detail.summaries += 1;
    live.push({ link, org });
  }

  const existing = await huntressStore.listForTenant(tenantId);
  const readAt = new Map(existing.map((row) => [String(row.clientId), row.usageFetchedAt ?? null]));

  for (const { link, org } of oldestFirst(live, readAt)) {
    if (Date.now() - started > budgetMs) { detail.remaining += 1; continue; }
    try {
      const read = await connector.readOrganisation(org.id);
      await huntressStore.recordUsage(tenantId, {
        clientId: link.clientId, orgId: read.id, orgName: read.name, usage: read.usage,
      });
      detail.usages += 1;
    } catch (err) {
      // Best effort per client. A Huntress outage must not make a
      // client's documentation unreadable, and one organisation
      // refusing must not take the other hundred down.
      detail.failed += 1;
      await huntressStore.recordError(tenantId, link.clientId, err.message ?? 'read failed');
      if (log) log.warn?.(`[huntress] organisation ${org.id} failed: ${err.message}`);
    }
  }

  if (auditor) {
    await auditWith(auditor)({
      tenantId,
      action: Actions.CLIENT_SOURCE_LISTED,
      outcome: detail.failed > 0 ? 'partial' : 'ok',
      objectType: 'huntress',
      detail,
    });
  }

  return detail;
}

// EasyDMARC. One read per ORGANISATION, not per client.
//
// Every client's domains come back in the same call, because they sit
// in domain groups under the one organisation. Two organisations means
// two calls for the whole estate, so there is no budget to spend and
// no oldest first ordering to do: everybody gets read every run.
export async function syncDomainAuthentication(tenantId, { auditor = null, log = null } = {}) {
  const connector = await getEasyDmarcConnector(tenantId);

  const [{ organisations, groups }, links] = await Promise.all([
    connector.listGroups(),
    clientLinkStore.listForSource(tenantId, 'easydmarc'),
  ]);

  const groupById = new Map(groups.map((g) => [String(g.id), g]));
  await clientLinkStore.markSeen(tenantId, 'easydmarc', groups.map((g) => g.id));

  const detail = {
    organisations: organisations.length,
    groups: groups.length,
    joined: links.length,
    read: 0, missing: 0, failed: 0, ungrouped: 0,
  };

  // Read each organisation once. A failure here is a failure for every
  // client under it, so it is recorded per client below rather than
  // thrown away.
  const byOrg = new Map();
  for (const org of organisations) {
    try {
      const { window, rows } = await connector.readOrganisationDomains(org.id);
      byOrg.set(String(org.id), { window, byGroup: groupRows(rows), error: null });
      // Domains filed under no group belong to nobody, and that is
      // worth counting rather than losing.
      detail.ungrouped += (groupRows(rows).get(null) ?? []).length;
    } catch (err) {
      byOrg.set(String(org.id), { window: null, byGroup: new Map(), error: err.message ?? 'read failed' });
      if (log) log.warn?.(`[easydmarc] organisation ${org.id} failed: ${err.message}`);
    }
  }

  for (const link of links) {
    const group = groupById.get(String(link.externalId));
    if (!group) {
      detail.missing += 1;
      await domainAuthStore.recordError(
        tenantId, link.clientId,
        'EasyDMARC no longer reports the domain group this client is joined to.',
        link.externalId,
      );
      continue;
    }

    const org = byOrg.get(String(group.orgId));
    if (!org || org.error) {
      detail.failed += 1;
      await domainAuthStore.recordError(
        tenantId, link.clientId,
        org?.error ?? 'the organisation could not be read',
        group.id,
      );
      continue;
    }

    // An empty list here is a real answer: the group exists and has no
    // domains in it. That is different from the read having failed,
    // and recordError is not called for it.
    //
    // By id first. The overview call named a group only by name; the
    // domain list names it by both, and EasyDMARC's own examples
    // disagree about which of the two `domainGroup` holds, so matching
    // on the name alone would file a client's domains under nobody on
    // the day they change their mind.
    const rows = org.byGroup.get(String(group.id)) ?? org.byGroup.get(group.name) ?? [];
    const reading = readingFrom({ data: rows }, { window: org.window });

    await domainAuthStore.record(tenantId, {
      clientId: link.clientId,
      externalId: group.id,
      externalName: group.name,
      reading,
    });
    detail.read += 1;
  }

  if (auditor) {
    await auditWith(auditor)({
      tenantId,
      action: Actions.CLIENT_SOURCE_LISTED,
      outcome: detail.failed > 0 ? 'partial' : 'ok',
      objectType: 'easydmarc',
      detail,
    });
  }

  return detail;
}

// --- what the client page asks for ---------------------------------------

// The Security section. The plan rows for the security group, each with
// whatever the system mapped to it says, and the honest sentence when
// nothing can say anything.
export async function forClient(tenantId, clientId) {
  const [plan, mapped, links, huntressRow, domainRow, areas, items, evidence,
    systems] = await Promise.all([
    planService.forClient(tenantId, clientId),
    featureSourceStore.sourceByFeature(tenantId),
    clientLinkStore.listForClient(tenantId, clientId),
    huntressStore.findForClient(tenantId, clientId),
    domainAuthStore.findForClient(tenantId, clientId),
    // The section's own shape, which is no longer "whichever plan
    // features happen to sit in the Security group". An item can be a
    // plan feature or can stand alone, and both are filed under a
    // heading somebody chose.
    securityStore.listAreas(tenantId),
    securityStore.listItems(tenantId),
    securityStore.listEvidence(tenantId, clientId),
    // For the "what do they actually use" picker. Lindentech's own list
    // of systems, not the client's data, so anybody who can see this
    // client can see it; without it a technician recording an answer
    // would have to type the product name as free text every time and
    // the console address would never come with it.
    accountabilityStore.listSystems(tenantId, { includeRetired: false }),
  ]);

  const readings = { huntress: huntressRow, easydmarc: domainRow };
  const linkBySource = new Map(links.map((link) => [link.source, link]));

  const group = (plan.groups ?? []).find((g) => g.domainKey === 'security') ?? null;
  const rows = group
    ? (plan.features ?? []).filter((f) => String(f.groupId) === String(group.id))
    : [];

  const out = {
    group,
    onPlan: plan.onPlan,
    // One block per vendor, so the screen can say where each answer
    // came from and when, rather than naming one system for all of
    // them.
    sources: Object.values(SOURCES).map((source) => {
      const link = linkBySource.get(source.key) ?? null;
      const reading = readings[source.key] ?? null;
      return {
        key: source.key,
        label: source.label,
        link: link
          ? {
            orgId: link.externalId,
            orgName: link.externalName,
            matchedBy: link.matchedBy,
            confirmedAt: link.confirmedAt,
          }
          : null,
        reading: reading
          ? {
            orgName: reading.orgName ?? reading.externalName ?? null,
            // Huntress has two readings with two ages; EasyDMARC has
            // one. Whichever is the freshest statement about products
            // is the one the screen should date.
            fetchedAt: reading.usageFetchedAt ?? reading.fetchedAt ?? reading.summaryFetchedAt ?? null,
            lastError: reading.lastError ?? null,
          }
          : null,
      };
    }),
    features: rows.map((feature) => {
      const id = String(feature.featureId ?? feature.id);
      const mapping = mapped.get(id) ?? null;

      if (!mapping) {
        return {
          ...feature,
          inPlace: {
            state: 'notMapped',
            source: null,
            sourceKey: null,
            count: null,
            sentence: 'Nobody has said what answers this.',
          },
        };
      }

      const source = SOURCES[mapping.source] ?? null;
      if (!source) {
        // A mapping to a vendor this build no longer has. Said, not
        // swallowed: it is a row that used to be answered and is not.
        return {
          ...feature,
          inPlace: {
            state: 'notMapped',
            source: mapping.source,
            sourceKey: mapping.sourceKey,
            count: null,
            sentence: `Nothing here reads ${mapping.source} any more.`,
          },
        };
      }

      const state = source.coverageFor({
        sourceKey: mapping.sourceKey,
        reading: readings[source.key] ?? null,
        linked: linkBySource.has(source.key),
      });

      return {
        ...feature,
        inPlace: {
          ...state,
          source: source.key,
          sourceLabel: source.label,
          sentence: source.sentenceFor(state.state),
        },
      };
    }),
  };

  // Everything above is per plan feature. The headings are the screen's
  // shape, so they are assembled from the features rather than instead
  // of them: the entitlement and the vendor reading are looked up by
  // feature id, and an item with no feature simply has neither.
  const entitlements = new Map(
    (plan.features ?? []).map((f) => [String(f.featureId ?? f.id), f]),
  );
  // Named for what it is at this point: the answer each feature already
  // has, not the raw vendor rows above, which are keyed by vendor.
  const inPlaceByFeature = new Map(
    (out.features ?? []).map((f) => [String(f.featureId ?? f.id), f.inPlace]),
  );
  const byItem = new Map(evidence.map((row) => [String(row.itemId), row]));

  out.areas = buildAreas({
    areas, items, entitlements, readings: inPlaceByFeature, evidence: byItem,
  });
  out.summary = summarise(out.areas);
  // A plan feature in the Security group that nobody has filed under a
  // heading. Named rather than dropped: a security control missing from
  // the security screen is the worst thing this section can do.
  out.unfiled = unfiled(rows, items);
  out.systems = systems.map((s) => ({ id: s.id, name: s.name, url: s.url }));
  out.responsibilities = RESPONSIBILITIES;
  out.clientResponses = CLIENT_RESPONSES;

  return out;
}

// --- the domains, ours against theirs ------------------------------------
//
// A join, not an import. The domain assets came from Halo and may have
// a technician's notes on them; EasyDMARC knows the DMARC policy and
// how much mail is passing. Neither overwrites the other.

const DOMAIN_TYPE_KEYS = Object.freeze(['domain', 'website']);

export async function domainsForClient(tenantId, clientId) {
  const [assets, types, reading, link] = await Promise.all([
    assetStore.listForClient(tenantId, clientId, { includeArchived: true }),
    assetTypeStore.listTypes(tenantId),
    domainAuthStore.findForClient(tenantId, clientId),
    clientLinkStore.findForClient(tenantId, clientId, 'easydmarc'),
  ]);

  const domainTypeIds = new Set(
    types.filter((t) => DOMAIN_TYPE_KEYS.includes(t.key)).map((t) => String(t.id)),
  );
  const ours = assets.filter((a) => domainTypeIds.has(String(a.assetTypeId)));

  // Stored as jsonb by the sync, already shaped by the domain module.
  const theirs = Array.isArray(reading?.domains) ? reading.domains : [];

  const match = matchDomains({
    assets: ours.map((a) => ({ id: a.id, name: a.name, status: a.status })),
    domains: theirs,
  });

  return {
    joined: Boolean(link),
    link: link ? { groupId: link.externalId, groupName: link.externalName } : null,
    // Absent is not empty: no reading at all is a different fact from a
    // reading that found no domains, and the screen says which.
    read: Boolean(reading),
    fetchedAt: reading?.fetchedAt ?? null,
    lastError: reading?.lastError ?? null,
    ...match,
  };
}

// Write down a domain EasyDMARC is watching that nobody here has.
//
// Creates an asset, which is a new kind of write for this codebase: the
// first one into `assets` that is not the Halo import. Two guards, and
// both matter.
//
// The name is never taken from the request. It is looked up in the
// reading, so a client cannot post any string and have an asset made
// from it, and so the asset is named exactly what EasyDMARC calls it.
//
// And a domain that already matches an asset is refused rather than
// duplicated.
export async function adoptDomain(auditor, tenantId, clientId, requested, { userId = null } = {}) {
  const view = await domainsForClient(tenantId, clientId);
  const key = normaliseDomain(requested);
  if (key === '') throw badRequest('That is not a domain name.');

  const found = view.extra.find((d) => d.key === key);
  if (!found) {
    throw badRequest('EasyDMARC does not report that domain for this client, or it is already written down here.');
  }

  const type = await assetTypeStore.findTypeByKey(tenantId, 'domain');
  if (!type) {
    throw badRequest('There is no Domain asset type. Admin, Assets is where types are added.');
  }

  const asset = await assetStore.createFromSource(tenantId, {
    clientId,
    // What EasyDMARC calls it, not what the browser sent.
    name: found.domain,
    assetTypeId: type.id,
    source: 'easydmarc',
    sourceTypeName: 'Domain',
  });

  await auditWith(auditor)({
    tenantId,
    action: Actions.ASSET_CREATED,
    outcome: 'ok',
    objectType: 'asset',
    objectId: asset.id,
    clientId,
    detail: { source: 'easydmarc', name: found.domain, createdBy: userId },
  });

  return asset;
}

// Confirming a batch. The same decision as confirming one, taken over
// a list, which is how somebody actually reviews sixty rows.
//
// `clientIds` is what the screen had on it. An empty list means
// confirm every one that is still matched by name, which is the
// button that says so.
// `canSee` is the caller's entitlement, passed in rather than assumed.
// An empty list means "every one still matched by name", and every one
// has to mean every one THEY can see or this route quietly confirms
// links on clients they were never shown.
export async function confirmLinks(auditor, tenantId, sourceKey, clientIds, userId, {
  canSee = () => true,
} = {}) {
  const source = sourceFor(sourceKey);

  let ids = Array.isArray(clientIds) ? clientIds.filter(Boolean).map(String) : [];
  if (ids.length === 0) {
    const links = await clientLinkStore.listForSource(tenantId, source.key);
    ids = links.filter((l) => l.matchedBy === 'name').map((l) => String(l.clientId));
  }
  ids = ids.filter((id) => canSee(id));
  if (ids.length === 0) return { confirmed: 0 };

  const result = await clientLinkStore.confirmMany(tenantId, source.key, ids, userId ?? null);

  await auditWith(auditor)({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: source.key,
    detail: { source: source.key, confirmed: result.confirmed, asked: ids.length },
  });
  return result;
}

// --- the machines, ours against Huntress's ------------------------------

// The asset types a Huntress agent could be installed on. Keys from
// domain/assetTypes.js, not guesses: a printer with no agent is not a
// finding and must not be counted as one.
const AGENT_ASSET_TYPES = Object.freeze([
  'server', 'virtualisation_host', 'virtual_machine', 'workstation', 'laptop',
]);

// The agent sweep. One read of every machine in the account, split by
// the organisation each belongs to, written against the clients joined
// to those organisations.
//
// Separate from syncCoverage because it is a different read with a
// different age, and because a client can have a fresh agent list and
// a stale usage reading. Running it is one call to the vendor either
// way, so there is nothing to save by folding them together and a
// date to lose.
export async function syncAgents(tenantId, { auditor = null, log = null } = {}) {
  const connector = await getHuntressConnector(tenantId);

  const [organisations, links, raw] = await Promise.all([
    connector.listOrganisations(),
    clientLinkStore.listForSource(tenantId, 'huntress'),
    connector.listAgents(),
  ]);

  const orgById = new Map(organisations.map((org) => [String(org.id), org]));
  const byOrg = groupByOrganisation(raw);

  const detail = {
    organisations: organisations.length,
    joined: links.length,
    agents: raw.length,
    written: 0,
    missing: 0,
    // Machines in an organisation no client is joined to. Not an
    // error, and worth a number: they are protected and invisible.
    unattributed: 0,
  };

  const joinedOrgIds = new Set(links.map((l) => String(l.externalId)));
  for (const [orgId, list] of byOrg) {
    if (!joinedOrgIds.has(String(orgId))) detail.unattributed += list.length;
  }

  for (const link of links) {
    const org = orgById.get(String(link.externalId));
    if (!org) {
      detail.missing += 1;
      continue;
    }
    try {
      const agents = (byOrg.get(String(link.externalId)) ?? []).map(agentFrom);
      await huntressStore.recordAgents(tenantId, {
        clientId: link.clientId, orgId: org.id, orgName: org.name, agents,
      });
      detail.written += 1;
    } catch (err) {
      await huntressStore.recordError(tenantId, link.clientId, err.message ?? 'agent write failed');
      if (log) log.warn?.(`[huntress] agents for organisation ${org.id} failed: ${err.message}`);
    }
  }

  if (auditor) {
    await auditWith(auditor)({
      tenantId,
      action: Actions.CLIENT_SOURCE_LISTED,
      outcome: 'ok',
      objectType: 'huntress',
      detail,
    });
  }

  return detail;
}

// What the client's Assets section asks for: the machines we have
// documented, against the machines Huntress is protecting.
export async function agentsForClient(tenantId, clientId) {
  const [assets, types, coverage, link] = await Promise.all([
    assetStore.listForClient(tenantId, clientId, { includeArchived: true }),
    assetTypeStore.listTypes(tenantId),
    huntressStore.findForClient(tenantId, clientId),
    clientLinkStore.findForClient(tenantId, clientId, 'huntress'),
  ]);

  // Only the kinds of asset that could have an agent on them. A
  // printer with no agent is not a finding and should not be counted
  // as one.
  const wanted = new Set(
    types.filter((t) => AGENT_ASSET_TYPES.includes(t.key)).map((t) => String(t.id)),
  );
  const ours = assets.filter((a) => wanted.has(String(a.assetTypeId)));

  const theirs = Array.isArray(coverage?.agents) ? coverage.agents : [];
  const match = matchAgents({
    assets: ours.map((a) => ({ id: a.id, name: a.name, status: a.status })),
    agents: theirs,
  });

  return {
    joined: Boolean(link),
    link: link ? { orgId: link.externalId, orgName: link.externalName } : null,
    // Absent is not empty: no sweep at all is a different fact from a
    // sweep that found no machines.
    read: Array.isArray(coverage?.agents),
    fetchedAt: coverage?.agentsFetchedAt ?? null,
    quietAfterDays: QUIET_AFTER_DAYS,
    ...match,
  };
}

// --- the section's own shape, and one client's answers ---------------------
//
// Thin over the store. The rules that matter are in
// domain/securityPosture.js, which is where they can be tested without
// a database.

const EVIDENCE_STATES = Object.freeze(['in_place', 'partial', 'not_in_place', 'not_applicable']);

// Every heading, every item, and the plan features in the Security group
// that nobody has filed under one. For the admin screen, so adding an
// item can offer the features that are not yet anywhere.
export async function shape(tenantId) {
  const [areas, items, plan, standards, systems] = await Promise.all([
    securityStore.listAreas(tenantId),
    securityStore.listItems(tenantId),
    planStore.listFeatures(tenantId),
    standardStore.listStandards(tenantId),
    accountabilityStore.listSystems(tenantId, { includeRetired: false }),
  ]);
  const groups = await planStore.listGroups(tenantId);
  const securityGroup = groups.find((g) => g.domainKey === 'security') ?? null;
  const inSecurityGroup = securityGroup
    ? plan.filter((f) => String(f.groupId) === String(securityGroup.id))
    : [];

  return {
    areas,
    items,
    // Offered when adding an item: every feature, because filing
    // "Security Baseline Assessment" from Reporting under Governance is
    // a reasonable thing to want and refusing it would be arbitrary.
    features: plan.map((f) => ({ id: f.id, name: f.name, groupId: f.groupId })),
    // What an item can point at. A standard carries the why and the how
    // to assess, which are then read off it rather than typed again
    // here, where the two copies would drift and a technician would get
    // different instructions depending on which screen they opened.
    standards: standards.map((s) => ({ id: s.id, title: s.title, domainId: s.domainId })),
    systems: systems.map((s) => ({ id: s.id, name: s.name, url: s.url })),
    unfiled: unfiled(inSecurityGroup, items),
  };
}

export async function createArea(tenantId, data, userId) {
  return securityStore.createArea(tenantId, data, userId);
}

export async function updateArea(tenantId, id, data) {
  return securityStore.updateArea(tenantId, id, data);
}

export async function removeArea(tenantId, id) {
  return securityStore.removeArea(tenantId, id);
}

export async function createItem(tenantId, data, userId) {
  if (!data.areaId) {
    const err = new Error('Say which heading it goes under');
    err.status = 400;
    throw err;
  }
  return securityStore.createItem(tenantId, data, userId);
}

export async function updateItem(tenantId, id, data) {
  return securityStore.updateItem(tenantId, id, data);
}

export async function removeItem(tenantId, id) {
  return securityStore.removeItem(tenantId, id);
}

export async function recordEvidence(tenantId, clientId, itemId, body, userId) {
  if (!EVIDENCE_STATES.includes(body.state)) {
    const err = new Error(`Say whether it is in place. One of: ${EVIDENCE_STATES.join(', ')}`);
    err.status = 400;
    throw err;
  }
  // The item has to exist and has to be this tenant's. Without this a
  // guessed id would write a row nothing can ever draw.
  const item = await securityStore.findItem(tenantId, itemId);
  if (!item) {
    const err = new Error('That item does not exist');
    err.status = 400;
    throw err;
  }
  checkRecord(body);
  return securityStore.recordEvidence(tenantId, clientId, itemId, body, userId);
}

// The parts a person types, checked here rather than left to the table
// constraints, so a mistake comes back as a sentence instead of a 500
// with a constraint name in it.
function checkRecord(body) {
  const bad = (message) => {
    const err = new Error(message);
    err.status = 400;
    throw err;
  };
  const responsibility = body.responsibility || null;
  if (responsibility && !RESPONSIBILITY_KEYS.includes(responsibility)) {
    bad(`Say who runs it. One of: ${RESPONSIBILITY_KEYS.join(', ')}`);
  }
  const response = body.clientResponse || null;
  if (response && !CLIENT_RESPONSE_KEYS.includes(response)) {
    bad(`One of: ${CLIENT_RESPONSE_KEYS.join(', ')}`);
  }
  // A client cannot have answered something nobody put to them, and a
  // recorded "they declined" with no date of us raising it is exactly the
  // record that falls over the day somebody needs it.
  if (response && !(body.raisedOn || null)) {
    bad('Put the date it was raised with them before recording what they said.');
  }
}

export async function clearEvidence(tenantId, clientId, itemId) {
  return securityStore.clearEvidence(tenantId, clientId, itemId);
}
