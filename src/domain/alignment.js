// How aligned a client is with the Lindentech standard.
//
// Pure. No database, no network, no clock. Everything here is a function of
// what it is given, which is the only way the scoring is arguable rather
// than mysterious.
//
// Two rules do most of the work:
//
//   Not assessed and not applicable are different facts. One lowers the
//   coverage. The other leaves the standard out of the sum entirely. A
//   product that renders them the same is lying about how much it looked at.
//
//   The overall score is weighted across the items, not averaged across the
//   domains. Lindentech's current tool averages the domains, so a domain
//   assessed on two items carries the same share of the headline as one
//   assessed on nine. meanOfDomains is kept below so the two can be shown
//   side by side rather than argued about.

export const RATINGS = ['satisfactory', 'needs_attention', 'at_risk', 'not_applicable'];

// Out of three, which is the scale Lindentech's assessment already uses.
// Verified against the Bourkes report: Network scored 4 satisfactory and 5
// needs attention, giving 17 of 27, which is the 62.96% on the report.
const POINTS = {
  satisfactory: 3,
  needs_attention: 1,
  at_risk: 0,
};

const MAX_POINTS = 3;

export function ratingPoints(rating) {
  return Object.prototype.hasOwnProperty.call(POINTS, rating) ? POINTS[rating] : null;
}

export function isScored(rating) {
  return ratingPoints(rating) !== null;
}

function pct(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function clampWeight(weight) {
  const n = Number(weight);
  if (!Number.isFinite(n)) return 3;
  return Math.min(5, Math.max(1, Math.round(n)));
}

// --- the library, as this client sees it ------------------------------------

// A client either follows the standard, overrides it, or excludes it. A
// client that follows it stores nothing, so an edit to the standard reaches
// everybody who inherits it and nobody who already decided otherwise. Same
// shape as processInheritance one level across.
export function resolveStandards(standards = [], clientStandards = []) {
  const byStandard = new Map();
  for (const row of clientStandards) {
    if (!row || !row.standardId) continue;
    byStandard.set(String(row.standardId), row);
  }

  return standards.map((standard) => {
    const exception = byStandard.get(String(standard.id));
    const base = {
      standardId: standard.id,
      domainId: standard.domainId,
      domainKey: standard.domainKey ?? null,
      domainName: standard.domainName ?? null,
      key: standard.key,
      title: standard.title,
      why: standard.why ?? null,
      howToAssess: standard.howToAssess ?? null,
      evidenceSystem: standard.evidenceSystem ?? null,
      autoSource: standard.autoSource ?? null,
      weight: clampWeight(standard.weight),
      satisfactoryDescriptor: standard.satisfactoryDescriptor ?? null,
      needsAttentionDescriptor: standard.needsAttentionDescriptor ?? null,
      atRiskDescriptor: standard.atRiskDescriptor ?? null,
      links: standard.links ?? [],
      origin: 'standard',
      reason: null,
      remediation: null,
      decidedBy: null,
      decidedAt: null,
      // What the standard says, kept beside what this client does, so the
      // difference is visible rather than merely applied.
      standard: null,
    };

    if (!exception) return base;

    if (exception.action === 'exclude') {
      return {
        ...base,
        origin: 'excluded',
        exceptionId: exception.id,
        reason: exception.reason ?? null,
        remediation: exception.remediation ?? null,
        decidedBy: exception.decidedBy ?? null,
        decidedAt: exception.decidedAt ?? null,
      };
    }

    return {
      ...base,
      origin: 'overridden',
      exceptionId: exception.id,
      title: exception.title ?? standard.title,
      why: exception.why ?? standard.why ?? null,
      howToAssess: exception.howToAssess ?? standard.howToAssess ?? null,
      weight: clampWeight(exception.weight ?? standard.weight),
      reason: exception.reason ?? null,
      remediation: exception.remediation ?? null,
      decidedBy: exception.decidedBy ?? null,
      decidedAt: exception.decidedAt ?? null,
      standard: {
        title: standard.title,
        why: standard.why ?? null,
        howToAssess: standard.howToAssess ?? null,
        weight: clampWeight(standard.weight),
      },
    };
  });
}

// Before changing a standard, say who it reaches. The consequence belongs
// before the change, not after it.
export function impactOfStandardChange(standardId, clientStandards = [], clientNames = new Map()) {
  const key = String(standardId);
  const overridden = [];
  const excluded = [];

  for (const row of clientStandards) {
    if (!row || String(row.standardId) !== key) continue;
    const name = clientNames.get(String(row.clientId)) ?? String(row.clientId);
    if (row.action === 'exclude') excluded.push(name);
    else overridden.push(name);
  }

  return {
    overridden,
    excluded,
    willNotChange: [...overridden, ...excluded].sort(),
  };
}

// --- the assessment ---------------------------------------------------------

// Build the items for a new assessment from the standards this client is
// actually held to. Excluded standards do not appear at all: they were
// decided, with a reason, and re-asking the question every time is how an
// exception quietly becomes a finding again.
export function planAssessment(resolved = []) {
  return resolved
    .filter((entry) => entry.origin !== 'excluded')
    .map((entry) => ({
      standardId: entry.standardId,
      domainId: entry.domainId,
      titleAtTime: entry.title,
      whyAtTime: entry.why,
      howToAssessAtTime: entry.howToAssess,
      weightAtTime: entry.weight,
      rating: null,
    }));
}

// The score, and how much of the standard it describes.
//
// items: { domainId, domainName, rating, weightAtTime, ... }
export function scoreAssessment(items = []) {
  const domains = new Map();

  let points = 0;
  let possible = 0;
  let scored = 0;
  let applicable = 0;
  let notApplicable = 0;
  let notAssessed = 0;
  const bands = { satisfactory: 0, needs_attention: 0, at_risk: 0, not_applicable: 0 };

  for (const item of items) {
    const domainId = item.domainId == null ? 'none' : String(item.domainId);
    if (!domains.has(domainId)) {
      domains.set(domainId, {
        domainId: item.domainId ?? null,
        domainName: item.domainName ?? null,
        points: 0,
        possible: 0,
        scored: 0,
        applicable: 0,
        notApplicable: 0,
        notAssessed: 0,
        bands: { satisfactory: 0, needs_attention: 0, at_risk: 0, not_applicable: 0 },
      });
    }
    const domain = domains.get(domainId);
    if (!domain.domainName && item.domainName) domain.domainName = item.domainName;

    if (item.rating === 'not_applicable') {
      notApplicable += 1;
      domain.notApplicable += 1;
      bands.not_applicable += 1;
      domain.bands.not_applicable += 1;
      continue;
    }

    applicable += 1;
    domain.applicable += 1;

    const earned = ratingPoints(item.rating);
    if (earned === null) {
      notAssessed += 1;
      domain.notAssessed += 1;
      continue;
    }

    const weight = clampWeight(item.weightAtTime ?? item.weight);
    scored += 1;
    domain.scored += 1;
    bands[item.rating] += 1;
    domain.bands[item.rating] += 1;

    points += weight * earned;
    possible += weight * MAX_POINTS;
    domain.points += weight * earned;
    domain.possible += weight * MAX_POINTS;
  }

  const domainList = [...domains.values()]
    .map((d) => ({
      domainId: d.domainId,
      domainName: d.domainName,
      score: pct(d.points, d.possible),
      coverage: pct(d.scored, d.applicable),
      scored: d.scored,
      applicable: d.applicable,
      notApplicable: d.notApplicable,
      notAssessed: d.notAssessed,
      bands: d.bands,
    }))
    .sort((a, b) => String(a.domainName ?? '').localeCompare(String(b.domainName ?? '')));

  const withScore = domainList.filter((d) => d.score !== null);
  const meanOfDomains = withScore.length
    ? Math.round((withScore.reduce((sum, d) => sum + d.score, 0) / withScore.length) * 10) / 10
    : null;

  return {
    // Of what was assessed, how aligned is the client.
    score: pct(points, possible),
    // How much of the standard was actually looked at. Never leave this off
    // the screen: a score over a quarter of the items is a stale page that
    // looks fresh.
    coverage: pct(scored, applicable),
    total: items.length,
    scored,
    applicable,
    notApplicable,
    notAssessed,
    bands,
    domains: domainList,
    // What Lindentech's current tool would say, for comparison only.
    meanOfDomains,
  };
}

// What is out of alignment, worst first. The gap is the weight multiplied by
// how far short the rating fell, so a heavy standard at risk outranks a
// light one, which is the whole reason for weighting.
export function gaps(items = []) {
  return items
    .filter((item) => item.rating === 'at_risk' || item.rating === 'needs_attention')
    .map((item) => {
      const weight = clampWeight(item.weightAtTime ?? item.weight);
      const earned = ratingPoints(item.rating) ?? 0;
      return {
        ...item,
        weight,
        gap: weight * (MAX_POINTS - earned),
      };
    })
    .sort((a, b) => b.gap - a.gap
      || String(a.titleAtTime ?? a.title ?? '').localeCompare(String(b.titleAtTime ?? b.title ?? '')));
}

// A finding, ready to become an initiative without anybody reopening the
// report. The comment is the actual work and carries across untouched.
export function initiativeFrom(item) {
  if (!item) return null;
  const title = item.titleAtTime ?? item.title ?? 'Untitled finding';
  return {
    assessmentItemId: item.id ?? null,
    domainId: item.domainId ?? null,
    title,
    summary: item.comment ?? null,
    recommendation: null,
    priority: item.rating === 'at_risk' ? 1 : 3,
  };
}

// --- what a client's plan already answers -----------------------------------

// A client on a plan that includes a thing is evidence that the thing is in
// place, and it is worth saying so rather than making somebody type it
// again. It is still only a suggestion: a person confirms the rating, the
// same rule as asset type mapping and identity linking.
//
// planFeatures: [{ standardId, included }] for the plans this client holds.
export function suggestFromPlan(resolved = [], planFeatures = [], planNames = new Map()) {
  const byStandard = new Map();
  for (const feature of planFeatures) {
    if (!feature || !feature.standardId) continue;
    const key = String(feature.standardId);
    const existing = byStandard.get(key);
    // 'yes' beats 'optional' beats 'addon'. A hard no says nothing about
    // whether the client has it some other way, so it is not evidence.
    const rank = { yes: 3, optional: 2, addon: 1 };
    if (!existing || (rank[feature.included] ?? 0) > (rank[existing.included] ?? 0)) {
      byStandard.set(key, feature);
    }
  }

  const suggestions = [];
  for (const entry of resolved) {
    if (entry.origin === 'excluded') continue;
    const feature = byStandard.get(String(entry.standardId));
    if (!feature || feature.included !== 'yes') continue;
    const planName = planNames.get(String(feature.planId)) ?? 'their plan';
    suggestions.push({
      standardId: entry.standardId,
      suggestedRating: 'satisfactory',
      suggestedReason: `Included in ${planName}: ${feature.featureName ?? 'a plan inclusion'}. Confirm it is actually in place.`,
    });
  }
  return suggestions;
}
