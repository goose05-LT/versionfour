import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RATINGS,
  ratingPoints,
  isScored,
  resolveStandards,
  impactOfStandardChange,
  planAssessment,
  scoreAssessment,
  gaps,
  initiativeFrom,
  suggestFromPlan,
} from '../src/domain/alignment.js';

// --- the scale --------------------------------------------------------------

test('the rating scale is the one the assessment already uses', () => {
  assert.equal(ratingPoints('satisfactory'), 3);
  assert.equal(ratingPoints('needs_attention'), 1);
  assert.equal(ratingPoints('at_risk'), 0);
  assert.equal(ratingPoints('not_applicable'), null);
  assert.equal(ratingPoints(null), null);
  assert.equal(ratingPoints('nonsense'), null);
});

test('scored means a rating that contributes points', () => {
  assert.equal(isScored('at_risk'), true);
  assert.equal(isScored('not_applicable'), false);
  assert.equal(isScored(null), false);
  assert.equal(RATINGS.length, 4);
});

// --- the real report --------------------------------------------------------
//
// Bourkes Real Estate, 13/11/2026. These are the figures printed on the PDF,
// and they are here so that a change to the scoring has to explain itself
// against a report somebody has already sent to a client.

function items(domainId, domainName, counts, weight = 3) {
  const out = [];
  for (const [rating, n] of Object.entries(counts)) {
    for (let i = 0; i < n; i += 1) {
      out.push({
        domainId,
        domainName,
        rating: rating === 'none' ? null : rating,
        weightAtTime: weight,
        titleAtTime: `${domainName} ${rating} ${i}`,
      });
    }
  }
  return out;
}

const BOURKES = [
  ...items('network', 'Network and Internet', { satisfactory: 4, needs_attention: 5 }),
  ...items('servers', 'Servers and Core Infrastructure', { satisfactory: 6, needs_attention: 1, at_risk: 2 }),
  ...items('endpoints', 'Endpoints', { satisfactory: 4, needs_attention: 2, at_risk: 2 }),
  ...items('identity', 'Identity and Access Management', { needs_attention: 2 }),
];

test('every domain figure on the Bourkes report reproduces exactly', () => {
  const result = scoreAssessment(BOURKES);
  const byName = new Map(result.domains.map((d) => [d.domainName, d]));

  assert.equal(byName.get('Network and Internet').score, 63);
  assert.equal(byName.get('Servers and Core Infrastructure').score, 70.4);
  assert.equal(byName.get('Endpoints').score, 58.3);
  assert.equal(byName.get('Identity and Access Management').score, 33.3);
});

test('the band counts on the front page reproduce too', () => {
  const result = scoreAssessment(BOURKES);
  assert.equal(result.bands.at_risk, 4);
  assert.equal(result.bands.needs_attention, 10);
  assert.equal(result.bands.satisfactory, 14);
  assert.equal(result.scored, 28);
});

test('the current overall score averages the domains, and that is the flaw', () => {
  const result = scoreAssessment(BOURKES);

  // What the report prints today.
  assert.equal(result.meanOfDomains, 56.3);

  // What weighting across the items says instead. Identity was assessed on
  // two items and should not carry the same quarter of the headline as
  // Network, which was assessed on nine.
  assert.equal(result.score, 61.9);
});

test('weighting changes the answer, which is the entire point', () => {
  // Same ratings, but the two at risk items in Servers are the heavy ones.
  const weighted = BOURKES.map((item) => ({
    ...item,
    weightAtTime: item.rating === 'at_risk' ? 5 : 3,
  }));

  const flat = scoreAssessment(BOURKES).score;
  const sharp = scoreAssessment(weighted).score;
  assert.ok(sharp < flat, `expected weighting a failure up to lower the score, ${sharp} vs ${flat}`);
});

// --- the rule that matters most ---------------------------------------------

test('not assessed lowers coverage and leaves the score alone', () => {
  const base = items('d', 'Domain', { satisfactory: 2 });
  const withBlank = [...base, ...items('d', 'Domain', { none: 2 })];

  const before = scoreAssessment(base);
  const after = scoreAssessment(withBlank);

  assert.equal(before.score, 100);
  assert.equal(after.score, 100, 'an item nobody looked at is not a failure');
  assert.equal(before.coverage, 100);
  assert.equal(after.coverage, 50, 'but it does mean half the standard is unexamined');
  assert.equal(after.notAssessed, 2);
});

test('not applicable leaves the standard out of the sum entirely', () => {
  const base = items('d', 'Domain', { satisfactory: 2 });
  const withNa = [...base, ...items('d', 'Domain', { not_applicable: 2 })];

  const after = scoreAssessment(withNa);
  assert.equal(after.score, 100);
  assert.equal(after.coverage, 100, 'a client with no printers is fully assessed, not half assessed');
  assert.equal(after.notApplicable, 2);
  assert.equal(after.applicable, 2);
});

test('not assessed and not applicable never render the same', () => {
  const notAssessed = scoreAssessment(items('d', 'D', { satisfactory: 1, none: 1 }));
  const notApplicable = scoreAssessment(items('d', 'D', { satisfactory: 1, not_applicable: 1 }));

  assert.notEqual(notAssessed.coverage, notApplicable.coverage);
  assert.equal(notAssessed.coverage, 50);
  assert.equal(notApplicable.coverage, 100);
});

test('an assessment nobody has started has no score rather than zero', () => {
  const result = scoreAssessment(items('d', 'D', { none: 5 }));
  assert.equal(result.score, null, 'zero would read as total failure');
  assert.equal(result.coverage, 0);
  assert.equal(result.meanOfDomains, null);
});

test('an empty assessment is empty, not perfect', () => {
  const result = scoreAssessment([]);
  assert.equal(result.score, null);
  assert.equal(result.coverage, null);
  assert.equal(result.total, 0);
});

// --- inheritance ------------------------------------------------------------

const LIBRARY = [
  {
    id: 's1', domainId: 'network', domainName: 'Network and Internet',
    key: 'net-business-internet', title: 'Business-grade internet with SLA',
    why: 'A consumer service has no committed restore time.',
    howToAssess: 'Check the contract.', weight: 4,
  },
  {
    id: 's2', domainId: 'print', domainName: 'Print Management',
    key: 'print-managed', title: 'Managed print', why: 'Queues break.', weight: 2,
  },
  {
    id: 's3', domainId: 'security', domainName: 'Security',
    key: 'sec-mfa-all-users', title: 'MFA enforced for all users',
    why: 'MFA is foundational.', weight: 5,
  },
];

test('a client that follows the standard stores nothing', () => {
  const resolved = resolveStandards(LIBRARY, []);
  assert.equal(resolved.length, 3);
  assert.ok(resolved.every((r) => r.origin === 'standard'));
  assert.equal(resolved[0].title, 'Business-grade internet with SLA');
  assert.equal(resolved[0].weight, 4);
  assert.equal(resolved[0].standard, null);
});

test('an override keeps the standard beside it, not instead of it', () => {
  const resolved = resolveStandards(LIBRARY, [{
    id: 'x1', clientId: 'c1', standardId: 's1', action: 'override',
    title: 'Business-grade internet, NBN FTTP acceptable',
    reason: 'Rural site, no fibre available to the premises.',
    remediation: 'Review when fibre reaches the street.',
    weight: 2,
  }]);

  const entry = resolved.find((r) => r.standardId === 's1');
  assert.equal(entry.origin, 'overridden');
  assert.equal(entry.title, 'Business-grade internet, NBN FTTP acceptable');
  assert.equal(entry.weight, 2);
  assert.equal(entry.reason, 'Rural site, no fibre available to the premises.');
  assert.equal(entry.remediation, 'Review when fibre reaches the street.');
  assert.equal(entry.standard.title, 'Business-grade internet with SLA');
  assert.equal(entry.standard.weight, 4);
});

test('an override that changes only the weight keeps the standard wording', () => {
  const resolved = resolveStandards(LIBRARY, [{
    id: 'x1', clientId: 'c1', standardId: 's3', action: 'override',
    reason: 'Single director, no staff.', weight: 3,
  }]);
  const entry = resolved.find((r) => r.standardId === 's3');
  assert.equal(entry.title, 'MFA enforced for all users');
  assert.equal(entry.why, 'MFA is foundational.');
  assert.equal(entry.weight, 3);
});

test('an exclusion is visible, with its reason, not merely absent', () => {
  const resolved = resolveStandards(LIBRARY, [{
    id: 'x2', clientId: 'c1', standardId: 's2', action: 'exclude',
    reason: 'Fully paperless. No printers on site.',
  }]);

  const entry = resolved.find((r) => r.standardId === 's2');
  assert.equal(entry.origin, 'excluded');
  assert.equal(entry.reason, 'Fully paperless. No printers on site.');
  assert.equal(resolved.length, 3, 'still on the screen, so somebody can disagree with it');
});

test('an excluded standard is not asked again at the next assessment', () => {
  const resolved = resolveStandards(LIBRARY, [{
    id: 'x2', clientId: 'c1', standardId: 's2', action: 'exclude', reason: 'No printers.',
  }]);
  const planned = planAssessment(resolved);
  assert.equal(planned.length, 2);
  assert.ok(!planned.some((p) => p.standardId === 's2'));
});

test('a planned assessment snapshots the standard as it is today', () => {
  const resolved = resolveStandards(LIBRARY, [{
    id: 'x1', clientId: 'c1', standardId: 's1', action: 'override',
    title: 'Rural wording', reason: 'Rural.', weight: 2,
  }]);
  const planned = planAssessment(resolved);
  const first = planned.find((p) => p.standardId === 's1');

  assert.equal(first.titleAtTime, 'Rural wording');
  assert.equal(first.weightAtTime, 2);
  assert.equal(first.rating, null, 'a new assessment starts unassessed, not satisfactory');
});

test('a weight outside one to five is brought back into range rather than trusted', () => {
  const resolved = resolveStandards(
    [{ id: 's9', domainId: 'd', key: 'k', title: 'T', weight: 99 }],
    [],
  );
  assert.equal(resolved[0].weight, 5);
});

// --- saying who a change reaches --------------------------------------------

test('before changing a standard, say who has already decided otherwise', () => {
  const names = new Map([['c1', 'Bourkes Real Estate'], ['c2', 'Alita Constructions'], ['c3', 'Alecto']]);
  const exceptions = [
    { clientId: 'c1', standardId: 's1', action: 'override' },
    { clientId: 'c2', standardId: 's1', action: 'exclude' },
    { clientId: 'c3', standardId: 's2', action: 'override' },
  ];

  const impact = impactOfStandardChange('s1', exceptions, names);
  assert.deepEqual(impact.overridden, ['Bourkes Real Estate']);
  assert.deepEqual(impact.excluded, ['Alita Constructions']);
  assert.deepEqual(impact.willNotChange, ['Alita Constructions', 'Bourkes Real Estate']);
});

// --- gaps and initiatives ---------------------------------------------------

test('the worst gap is the heaviest failure, not the first one found', () => {
  const list = gaps([
    { titleAtTime: 'Light and broken', rating: 'at_risk', weightAtTime: 1 },
    { titleAtTime: 'Heavy and shaky', rating: 'needs_attention', weightAtTime: 5 },
    { titleAtTime: 'Heavy and broken', rating: 'at_risk', weightAtTime: 5 },
    { titleAtTime: 'Fine', rating: 'satisfactory', weightAtTime: 5 },
  ]);

  assert.deepEqual(list.map((g) => g.titleAtTime), [
    'Heavy and broken',
    'Heavy and shaky',
    'Light and broken',
  ]);
  assert.equal(list[0].gap, 15);
  assert.equal(list[1].gap, 10);
});

test('an initiative carries the finding rather than restating it', () => {
  const draft = initiativeFrom({
    id: 'i1',
    domainId: 'servers',
    titleAtTime: 'Hardware warranty and lifecycle',
    rating: 'at_risk',
    comment: 'Dell R440 is 5 years 11 months old and is the single host for the DC.',
  });

  assert.equal(draft.assessmentItemId, 'i1');
  assert.equal(draft.title, 'Hardware warranty and lifecycle');
  assert.equal(draft.summary, 'Dell R440 is 5 years 11 months old and is the single host for the DC.');
  assert.equal(draft.priority, 1, 'at risk comes first');
});

test('a needs attention finding is not raised at the same priority as a risk', () => {
  const draft = initiativeFrom({ titleAtTime: 'Automated provisioning', rating: 'needs_attention' });
  assert.equal(draft.priority, 3);
});

// --- what the plan already answers ------------------------------------------

test('a plan inclusion suggests a rating and never sets one', () => {
  const resolved = resolveStandards(LIBRARY, []);
  const planNames = new Map([['p1', 'Cyber First']]);
  const suggestions = suggestFromPlan(resolved, [
    { planId: 'p1', standardId: 's3', included: 'yes', featureName: 'MFA enforced for every user' },
  ], planNames);

  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].standardId, 's3');
  assert.equal(suggestions[0].suggestedRating, 'satisfactory');
  assert.match(suggestions[0].suggestedReason, /Cyber First/);
  assert.match(suggestions[0].suggestedReason, /Confirm/);
});

test('a plan that excludes something says nothing about whether the client has it', () => {
  const resolved = resolveStandards(LIBRARY, []);
  const suggestions = suggestFromPlan(resolved, [
    { planId: 'p1', standardId: 's3', included: 'no', featureName: 'MFA' },
  ], new Map());
  assert.equal(suggestions.length, 0);
});

test('a standard this client is excused from gets no suggestion', () => {
  const resolved = resolveStandards(LIBRARY, [
    { clientId: 'c1', standardId: 's3', action: 'exclude', reason: 'No users.' },
  ]);
  const suggestions = suggestFromPlan(resolved, [
    { planId: 'p1', standardId: 's3', included: 'yes', featureName: 'MFA' },
  ], new Map());
  assert.equal(suggestions.length, 0);
});

test('two plans covering the same standard take the stronger inclusion', () => {
  const resolved = resolveStandards(LIBRARY, []);
  const suggestions = suggestFromPlan(resolved, [
    { planId: 'p1', standardId: 's3', included: 'addon', featureName: 'MFA add-on' },
    { planId: 'p2', standardId: 's3', included: 'yes', featureName: 'MFA included' },
  ], new Map([['p2', 'Cyber First']]));

  assert.equal(suggestions.length, 1);
  assert.match(suggestions[0].suggestedReason, /Cyber First/);
});
