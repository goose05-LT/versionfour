// Standards and assessments: orchestration only. The rules live in
// domain/alignment.js, which is pure and tested without a database.

import * as standardStore from '../stores/standardStore.js';
import * as planStore from '../stores/planStore.js';
import * as standardSignalStore from '../stores/standardSignalStore.js';
import * as huntressStore from '../stores/huntressStore.js';
import * as domainAuthStore from '../stores/domainAuthStore.js';
import { suggestFromSignals, mergeSuggestions } from '../domain/standardSignals.js';
import {
  resolveStandards,
  impactOfStandardChange,
  planAssessment,
  scoreAssessment,
  gaps,
  initiativeFrom,
  suggestFromPlan,
} from '../domain/alignment.js';
import { whatClientGets, evidenceForStandards } from '../domain/planMatrix.js';

// The library as one client is actually held to it: what is standard here,
// what this client does differently, and what they are excused from.
export async function standardsForClient(tenantId, clientId) {
  const [standards, exceptions] = await Promise.all([
    standardStore.listStandards(tenantId, { includeUnpublished: false }),
    standardStore.listClientStandards(tenantId, clientId),
  ]);

  const resolved = resolveStandards(standards, exceptions);

  const counts = {
    total: resolved.length,
    standard: resolved.filter((r) => r.origin === 'standard').length,
    overridden: resolved.filter((r) => r.origin === 'overridden').length,
    excluded: resolved.filter((r) => r.origin === 'excluded').length,
  };

  return { standards: resolved, counts };
}

// Before an edit to a standard, who it will not reach.
export async function impactOfChange(tenantId, standardId) {
  const exceptions = await standardStore.exceptionsForStandard(tenantId, standardId);
  const names = new Map(exceptions.map((e) => [String(e.clientId), e.clientName]));
  const impact = impactOfStandardChange(standardId, exceptions, names);

  const allExceptions = await standardStore.allExceptions(tenantId);
  const decided = new Set(allExceptions
    .filter((e) => String(e.standardId) === String(standardId))
    .map((e) => String(e.clientId)));

  return {
    ...impact,
    willNotChangeCount: decided.size,
    reasons: exceptions.map((e) => ({
      clientName: e.clientName, action: e.action, reason: e.reason,
    })),
  };
}

// Start an assessment. The items are the standards this client is held to,
// snapshotted as they read today. Where the client's plan already includes
// something, a suggestion is recorded against the item. It is a suggestion:
// nobody is rated by a plan.
export async function startAssessment(tenantId, { clientId, title, assessedOn, assessorUserId }) {
  const { standards } = await standardsForClient(tenantId, clientId);
  const items = planAssessment(standards);

  if (!items.length) {
    const err = new Error('there are no published standards to assess against');
    err.status = 400;
    throw err;
  }

  const assessment = await standardStore.createAssessment(
    tenantId,
    { clientId, title, assessedOn, assessorUserId },
    items,
  );

  const suggestions = await suggestionsForClient(tenantId, clientId, standards);
  const suggested = await standardStore.recordSuggestions(tenantId, assessment.id, suggestions);

  return { assessment, items: items.length, suggested };
}

async function suggestionsForClient(tenantId, clientId, resolved) {
  const [fromPlan, fromSignals] = await Promise.all([
    planSuggestions(tenantId, clientId, resolved),
    signalSuggestions(tenantId, clientId, resolved),
  ]);
  // A measurement beats an entitlement. Being on a plan that includes
  // EDR and Huntress reporting it is off are not the same quality of
  // evidence.
  return mergeSuggestions(fromPlan, fromSignals);
}

async function planSuggestions(tenantId, clientId, resolved) {
  const [clientPlans, features, values, plans] = await Promise.all([
    planStore.listClientPlans(tenantId, clientId),
    planStore.listFeatures(tenantId),
    planStore.listValues(tenantId),
    planStore.listPlans(tenantId),
  ]);

  if (!clientPlans.length || !features.length) return [];

  const gets = whatClientGets({ clientPlans, features, values, plans });
  const evidence = evidenceForStandards(gets, features);
  const planNames = new Map(plans.map((p) => [String(p.id), p.name]));

  return suggestFromPlan(resolved, evidence, planNames);
}

// What the systems actually measured. Every reading held for this
// client, handed to the signals the standards are mapped to.
async function signalSuggestions(tenantId, clientId, resolved) {
  const [signals, huntress, easydmarc] = await Promise.all([
    standardSignalStore.byStandard(tenantId),
    huntressStore.findForClient(tenantId, clientId).catch(() => null),
    domainAuthStore.findForClient(tenantId, clientId).catch(() => null),
  ]);

  if (signals.size === 0) return [];

  const standards = resolved.map((entry) => ({
    id: entry.standardId ?? entry.id,
    signal: signals.get(String(entry.standardId ?? entry.id)) ?? null,
  }));

  return suggestFromSignals({
    standards,
    readings: { huntress, easydmarc },
    // When each system was last read, so the suggestion can say so
    // and nobody has to trust a number with no date on it.
    readAt: {
      huntress: formatDay(huntress?.usageFetchedAt ?? huntress?.agentsFetchedAt ?? huntress?.summaryFetchedAt),
      easydmarc: formatDay(easydmarc?.fetchedAt),
    },
  });
}

function formatDay(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

// An assessment, scored. Never returns the score without the coverage.
export async function assessmentWithScore(tenantId, id) {
  const assessment = await standardStore.findAssessment(tenantId, id);
  if (!assessment) return null;

  const items = await standardStore.itemsFor(tenantId, id);
  const score = scoreAssessment(items);

  return {
    assessment,
    items,
    score,
    gaps: gaps(items).slice(0, 20),
  };
}

export async function publish(tenantId, id, version) {
  const items = await standardStore.itemsFor(tenantId, id);
  const score = scoreAssessment(items);
  const assessment = await standardStore.publishAssessment(tenantId, id, score, version);
  return { assessment, score };
}

// Raise an initiative from a finding, carrying the finding with it.
export async function raiseFromItem(tenantId, itemId, extra, userId) {
  const item = await standardStore.findItem(tenantId, itemId);
  if (!item) {
    const err = new Error('finding not found');
    err.status = 404;
    throw err;
  }

  const draft = initiativeFrom(item);

  return standardStore.createInitiative(tenantId, {
    ...draft,
    clientId: item.clientId,
    recommendation: extra?.recommendation ?? null,
    estimatedHours: extra?.estimatedHours ?? null,
    priority: extra?.priority ?? draft.priority,
    createdBy: userId,
  });
}

// What a client is out of alignment on right now, from their most recent
// published assessment. This is the flag: a standard somebody looked at and
// marked short of, visible without opening the assessment.
export async function alignmentForClient(tenantId, clientId) {
  const assessments = await standardStore.listAssessments(tenantId, { clientId });
  const latest = assessments.find((a) => a.status === 'published') ?? assessments[0] ?? null;

  const exceptions = await standardStore.listClientStandards(tenantId, clientId);

  if (!latest) {
    return {
      // Never assessed is a fact worth stating plainly, and it is not a
      // score of zero.
      assessed: false,
      assessment: null,
      score: null,
      gaps: [],
      exceptions,
    };
  }

  const items = await standardStore.itemsFor(tenantId, latest.id);
  return {
    assessed: true,
    assessment: latest,
    score: scoreAssessment(items),
    gaps: gaps(items),
    exceptions,
  };
}
