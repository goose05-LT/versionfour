// What a client is actually protected by, and the joining that makes it
// answerable.
//
// Three jobs, in the order they have to happen:
//
//   1. join each client to a Huntress organisation      (matching)
//   2. say which Huntress product answers which feature (mapping)
//   3. read what Huntress says and store it             (sync)
//
// The rules live in domain/clientLinks.js and domain/huntressCoverage.js
// so they are testable without a database or a vendor. This orchestrates.

import * as clientStore from '../stores/clientStore.js';
import * as clientLinkStore from '../stores/clientLinkStore.js';
import * as featureSourceStore from '../stores/featureSourceStore.js';
import * as huntressStore from '../stores/huntressStore.js';
import * as planService from '../plans/planService.js';
import * as planStore from '../stores/planStore.js';
import { getHuntressConnector } from '../connectors/index.js';
import { matchOrganisations, acceptableProposals, sentenceFor as linkSentence } from '../domain/clientLinks.js';
import { PRODUCTS, coverageFor, sentenceFor } from '../domain/huntressCoverage.js';
import { Actions } from '../audit/auditService.js';

export const SOURCE = 'huntress';

// App Service gives a request 230 seconds. A detail pass is one request
// per joined client at 60 a minute, so past about 150 clients it would
// not finish inside one. Rather than guess, it reads oldest first until
// the budget is gone and says how many are left; the next run continues
// where this one stopped.
const DEFAULT_BUDGET_MS = 170_000;

// An auditor arrives two ways in this codebase: a bare function from a
// route (req.audit) and an object carrying .audit from the scheduler, so
// an import can be recorded with nobody logged in. Taking both beats
// picking one and breaking the other caller.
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

// --- matching ------------------------------------------------------------

// The Huntress organisation list, live, against our clients. One or two
// requests, so this is cheap enough to be a page load.
export async function matchingView(auditor, tenantId) {
  const audit = auditWith(auditor);
  const connector = await getHuntressConnector(tenantId);

  const [organisations, clients, links] = await Promise.all([
    connector.listOrganisations(),
    clientStore.list(tenantId, { limit: 5000, includeArchived: true }),
    clientLinkStore.listForSource(tenantId, SOURCE),
  ]);

  // Reading the vendor's own list is a read of the vendor, not of a
  // client, and is recorded as its own thing. How many, never what.
  await audit({
    tenantId,
    action: Actions.CLIENT_SOURCE_LISTED,
    outcome: 'ok',
    objectType: 'huntress',
    detail: { organisations: organisations.length },
  });

  const result = matchOrganisations({
    organisations: organisations.map((org) => ({ id: org.id, name: org.name })),
    clients: clients.map((c) => ({ id: c.id, name: c.name, status: c.status })),
    links,
  });

  // Noting that the vendor still has these ids. Never a delete: a short
  // list from a half failed call must not unjoin forty clients.
  await clientLinkStore.markSeen(tenantId, SOURCE, organisations.map((o) => o.id));

  return {
    ...result,
    rows: result.rows.map((row) => ({ ...row, sentence: linkSentence(row.state, row.reason) })),
  };
}

export async function linkClient(auditor, tenantId, { clientId, externalId, externalName, userId }) {
  const audit = auditWith(auditor);
  if (!clientId || !externalId) throw badRequest('A client and an organisation are both needed.');

  let link;
  try {
    link = await clientLinkStore.link(tenantId, {
      clientId, source: SOURCE, externalId, externalName,
      matchedBy: 'person', confirmedBy: userId ?? null,
    });
  } catch (err) {
    // The other unique index. Two clients joined to one organisation
    // would put one client's security posture on another client's page,
    // which is the worst single thing this product could do, so it is a
    // refusal with a sentence rather than a 500.
    if (err.code === '23505') {
      throw badRequest('That Huntress organisation is already joined to another client. Unjoin it there first.');
    }
    throw err;
  }

  await audit({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: 'client',
    objectId: clientId,
    detail: { source: SOURCE, externalId: String(externalId) },
  });
  return link;
}

export async function unlinkClient(auditor, tenantId, clientId) {
  const audit = auditWith(auditor);
  const removed = await clientLinkStore.unlink(tenantId, clientId, SOURCE);
  // A reading taken about an organisation this client is no longer
  // joined to must not keep answering for them.
  const forgotten = await huntressStore.forget(tenantId, clientId);

  await audit({
    tenantId,
    action: Actions.CLIENT_UNLINKED,
    outcome: removed > 0 ? 'ok' : 'noop',
    objectType: 'client',
    objectId: clientId,
    detail: { source: SOURCE, coverageForgotten: forgotten },
  });
  return { removed, forgotten };
}

// The "accept the obvious ones" button. Only unambiguous proposals, and
// they are recorded as matched by name rather than by a person, because
// nobody looked at them one at a time and the screen should keep saying
// so.
export async function acceptProposals(auditor, tenantId) {
  const audit = auditWith(auditor);
  const view = await matchingView(auditor, tenantId);
  const proposals = acceptableProposals(view);
  if (proposals.length === 0) return { linked: 0, refused: [] };

  const result = await clientLinkStore.linkMany(tenantId, SOURCE, proposals, { matchedBy: 'name' });

  await audit({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: 'huntress',
    detail: { source: SOURCE, matchedBy: 'name', linked: result.linked, refused: result.refused.length },
  });
  return result;
}

export async function confirmLink(auditor, tenantId, clientId, userId) {
  const audit = auditWith(auditor);
  const link = await clientLinkStore.confirm(tenantId, clientId, SOURCE, userId);
  if (!link) throw badRequest('That client is not joined to Huntress.');
  await audit({
    tenantId,
    action: Actions.CLIENT_LINKED,
    outcome: 'ok',
    objectType: 'client',
    objectId: clientId,
    detail: { source: SOURCE, confirmed: true },
  });
  return link;
}

// --- mapping -------------------------------------------------------------

// Which Huntress product answers which plan feature. Five rows of
// configuration, and without them the Security section says nobody has
// said rather than guessing from a name.
export async function mappingView(tenantId) {
  const [all, groups, sources] = await Promise.all([
    planStore.listFeatures(tenantId),
    planStore.listGroups(tenantId),
    featureSourceStore.listForSource(tenantId, SOURCE),
  ]);

  const securityGroupId = groups.find((g) => g.domainKey === 'security')?.id ?? null;

  const byKey = new Map(sources.map((row) => [row.sourceKey, row]));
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

  return {
    products: PRODUCTS.map((product) => {
      const mapped = byKey.get(product.key) ?? null;
      const feature = mapped
        ? features.find((f) => String(f.id) === String(mapped.featureId)) ?? null
        : null;
      return {
        ...product,
        featureId: mapped?.featureId ?? null,
        featureName: feature?.name ?? null,
      };
    }),
    features,
  };
}

export async function setFeatureSource(auditor, tenantId, { featureId, sourceKey, userId }) {
  if (!PRODUCTS.some((p) => p.key === sourceKey)) {
    throw badRequest('That is not a Huntress product this reads.');
  }
  if (!featureId) throw badRequest('A feature is needed.');

  const row = await featureSourceStore.setSource(tenantId, {
    featureId, source: SOURCE, sourceKey, createdBy: userId ?? null,
  });
  await auditWith(auditor)({
    tenantId,
    action: Actions.FEATURE_SOURCE_MAPPED,
    outcome: 'ok',
    objectType: 'plan_feature',
    objectId: featureId,
    detail: { source: SOURCE, sourceKey },
  });
  return row;
}

export async function clearFeatureSource(auditor, tenantId, featureId) {
  const removed = await featureSourceStore.clearSource(tenantId, featureId, SOURCE);
  await auditWith(auditor)({
    tenantId,
    action: Actions.FEATURE_SOURCE_UNMAPPED,
    outcome: removed > 0 ? 'ok' : 'noop',
    objectType: 'plan_feature',
    objectId: featureId,
    detail: { source: SOURCE },
  });
  return { removed };
}

// --- the sync ------------------------------------------------------------

// Two passes, because there are two calls and they answer two different
// questions.
//
// The summary pass is one or two requests and covers every joined client.
// The detail pass is one request per client and is the only one that can
// say whether a product is on, so it is the one that matters and the one
// that has to be budgeted.
export async function syncCoverage(tenantId, { auditor = null, budgetMs = DEFAULT_BUDGET_MS, log = null } = {}) {
  const started = Date.now();
  const connector = await getHuntressConnector(tenantId);

  const [organisations, links] = await Promise.all([
    connector.listOrganisations(),
    clientLinkStore.listForSource(tenantId, SOURCE),
  ]);

  const orgById = new Map(organisations.map((org) => [String(org.id), org]));
  await clientLinkStore.markSeen(tenantId, SOURCE, organisations.map((o) => o.id));

  const detail = {
    organisations: organisations.length,
    joined: links.length,
    summaries: 0,
    usages: 0,
    missing: 0,
    failed: 0,
    remaining: 0,
  };

  // Pass one. Free, so everybody gets it.
  const live = [];
  for (const link of links) {
    const org = orgById.get(String(link.externalId));
    if (!org) {
      detail.missing += 1;
      // The reading is left exactly as it was. The row now says why it
      // is going to keep getting older.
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

  // Pass two, oldest first, until the budget is gone. A client nobody
  // has ever read comes before one read last night.
  const existing = await huntressStore.listForTenant(tenantId);
  const readAt = new Map(existing.map((row) => [String(row.clientId), row.usageFetchedAt ?? null]));
  live.sort((a, b) => {
    const left = readAt.get(String(a.link.clientId));
    const right = readAt.get(String(b.link.clientId));
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    return new Date(left) - new Date(right);
  });

  for (const { link, org } of live) {
    if (Date.now() - started > budgetMs) {
      detail.remaining += 1;
      continue;
    }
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

// --- what the client page asks for ---------------------------------------

// The Security section. The plan rows for the security group, each with
// what Huntress says about it, and the honest sentence when it cannot
// say anything.
export async function forClient(tenantId, clientId) {
  const [plan, sources, coverage, link] = await Promise.all([
    planService.forClient(tenantId, clientId),
    featureSourceStore.keyByFeature(tenantId, SOURCE),
    huntressStore.findForClient(tenantId, clientId),
    clientLinkStore.findForClient(tenantId, clientId, SOURCE),
  ]);

  const group = (plan.groups ?? []).find((g) => g.domainKey === 'security') ?? null;
  const rows = group
    ? (plan.features ?? []).filter((f) => String(f.groupId) === String(group.id))
    : [];

  const linked = Boolean(link);

  return {
    group,
    onPlan: plan.onPlan,
    link: link
      ? {
        orgId: link.externalId,
        orgName: link.externalName,
        matchedBy: link.matchedBy,
        confirmedAt: link.confirmedAt,
      }
      : null,
    coverage: coverage
      ? {
        orgId: coverage.orgId,
        orgName: coverage.orgName,
        summaryFetchedAt: coverage.summaryFetchedAt,
        usageFetchedAt: coverage.usageFetchedAt,
        lastError: coverage.lastError,
      }
      : null,
    features: rows.map((feature) => {
      const sourceKey = sources.get(String(feature.featureId ?? feature.id)) ?? null;
      const state = coverageFor({ sourceKey, coverage, linked });
      return {
        ...feature,
        inPlace: { ...state, sentence: sentenceFor(state.state) },
      };
    }),
  };
}
