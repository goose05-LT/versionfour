import assert from 'node:assert/strict';
import test from 'node:test';

import {
  INCLUSION,
  strongest,
  buildMatrix,
  whatClientGets,
  matrixSummary,
  evidenceForStandards,
} from '../src/domain/planMatrix.js';

const PLANS = [
  { id: 'p1', key: 'essentials', name: 'Essentials', position: 10 },
  { id: 'p2', key: 'cyber-first', name: 'Cyber First', position: 20 },
];

const GROUPS = [
  { id: 'g1', name: 'Microsoft 365', position: 10, domainId: 'collaboration' },
  { id: 'g2', name: 'Security', position: 20, domainId: 'security' },
];

const FEATURES = [
  { id: 'f1', groupId: 'g1', name: 'Business Premium licensing', position: 10, domainId: 'collaboration' },
  { id: 'f2', groupId: 'g2', name: 'MFA enforced for every user', position: 10, domainId: 'security', standardId: 's-mfa' },
  { id: 'f3', groupId: 'g2', name: 'Managed EDR', position: 20, domainId: 'security', standardId: 's-edr' },
];

const VALUES = [
  { planId: 'p1', featureId: 'f1', included: 'optional', detail: 'Business Standard included' },
  { planId: 'p2', featureId: 'f1', included: 'yes', detail: 'Business Premium' },
  { planId: 'p1', featureId: 'f2', included: 'no' },
  { planId: 'p2', featureId: 'f2', included: 'yes' },
  { planId: 'p2', featureId: 'f3', included: 'yes', detail: 'Huntress' },
  // f3 against p1 is deliberately missing: nobody has decided.
];

test('the inclusion values are the six the grid draws', () => {
  assert.deepEqual(INCLUSION, ['yes', 'no', 'optional', 'addon', 'payg', 'quoted']);
});

test('pay as you go and quoted beat a cross and lose to included', () => {
  assert.equal(strongest([{ included: 'no' }, { included: 'payg' }]).included, 'payg');
  assert.equal(strongest([{ included: 'payg' }, { included: 'yes' }]).included, 'yes');
  assert.equal(strongest([{ included: 'quoted' }, { included: 'payg' }]).included, 'payg');
  assert.equal(strongest([{ included: 'quoted' }, { included: 'no' }]).included, 'quoted');
});

test('a client on Core and Complete gets the Complete answer, not the PAYG one', () => {
  // Straight from Lindentech's guide: incident response is PAYG on Core and
  // included on Complete.
  const gets = whatClientGets({
    clientPlans: [{ planId: 'core' }, { planId: 'complete' }],
    features: [{ id: 'f', name: 'Incident response and recovery' }],
    values: [
      { planId: 'core', featureId: 'f', included: 'payg' },
      { planId: 'complete', featureId: 'f', included: 'yes' },
    ],
    plans: [{ id: 'core', name: 'MSP Core' }, { id: 'complete', name: 'MSP Complete' }],
  });
  assert.equal(gets[0].included, 'yes');
  assert.equal(gets[0].fromPlanName, 'MSP Complete');
});

test('the matrix is plans across the top and features down the side', () => {
  const matrix = buildMatrix({ plans: PLANS, groups: GROUPS, features: FEATURES, values: VALUES });

  assert.deepEqual(matrix.plans.map((p) => p.name), ['Essentials', 'Cyber First']);
  assert.deepEqual(matrix.groups.map((g) => g.name), ['Microsoft 365', 'Security']);
  assert.equal(matrix.featureCount, 3);
  assert.equal(matrix.cellCount, 6);
});

test('a cell nobody has decided is not drawn as a cross', () => {
  const matrix = buildMatrix({ plans: PLANS, groups: GROUPS, features: FEATURES, values: VALUES });
  const security = matrix.groups.find((g) => g.name === 'Security');
  const edr = security.rows.find((r) => r.name === 'Managed EDR');

  const essentials = edr.cells.find((c) => c.planId === 'p1');
  assert.equal(essentials.decided, false);
  assert.equal(essentials.included, null);

  const cyberFirst = edr.cells.find((c) => c.planId === 'p2');
  assert.equal(cyberFirst.decided, true);
  assert.equal(cyberFirst.included, 'yes');
});

test('an unfinished matrix says how unfinished it is', () => {
  const matrix = buildMatrix({ plans: PLANS, groups: GROUPS, features: FEATURES, values: VALUES });
  assert.equal(matrix.undecided, 1);

  const counts = matrixSummary(matrix);
  assert.deepEqual(counts, { yes: 3, no: 1, optional: 1, addon: 0, undecided: 1 });
});

test('a feature with no group still appears rather than vanishing', () => {
  const matrix = buildMatrix({
    plans: PLANS,
    groups: GROUPS,
    features: [...FEATURES, { id: 'f9', name: 'Loose feature', position: 5 }],
    values: VALUES,
  });
  const ungrouped = matrix.groups.find((g) => g.name === 'Ungrouped');
  assert.ok(ungrouped, 'a feature nobody filed is the one worth seeing');
  assert.equal(ungrouped.rows[0].name, 'Loose feature');
});

test('the strongest inclusion wins, and a cross never does', () => {
  assert.equal(strongest([{ included: 'no' }, { included: 'addon' }]).included, 'addon');
  assert.equal(strongest([{ included: 'optional' }, { included: 'yes' }]).included, 'yes');
  assert.equal(strongest([{ included: 'no' }]).included, 'no');
  assert.equal(strongest([]), null);
});

test('a client on two plans gets the better of the two', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'p1' }, { planId: 'p2' }],
    features: FEATURES,
    values: VALUES,
    plans: PLANS,
  });

  const mfa = gets.find((g) => g.featureId === 'f2');
  assert.equal(mfa.included, 'yes');
  assert.equal(mfa.fromPlanName, 'Cyber First', 'and says which plan gives it to them');
});

test('a plan a client has left stops counting', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'p1' }, { planId: 'p2', endedOn: '2026-06-30' }],
    features: FEATURES,
    values: VALUES,
    plans: PLANS,
  });

  const mfa = gets.find((g) => g.featureId === 'f2');
  assert.equal(mfa.included, 'no');
  assert.equal(mfa.fromPlanName, 'Essentials');
});

test('what a client gets is undecided where their plan never said', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'p1' }],
    features: FEATURES,
    values: VALUES,
    plans: PLANS,
  });

  const edr = gets.find((g) => g.featureId === 'f3');
  assert.equal(edr.decided, false);
  assert.equal(edr.included, null, 'not a cross, because nobody decided');
});

test('a client on no plan gets nothing decided, rather than everything refused', () => {
  const gets = whatClientGets({ clientPlans: [], features: FEATURES, values: VALUES, plans: PLANS });
  assert.equal(gets.length, 3);
  assert.ok(gets.every((g) => g.decided === false));
});

test('plan inclusions become evidence an assessment can suggest from', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'p2' }],
    features: FEATURES,
    values: VALUES,
    plans: PLANS,
  });
  const evidence = evidenceForStandards(gets, FEATURES);

  assert.equal(evidence.length, 2);
  const mfa = evidence.find((e) => e.standardId === 's-mfa');
  assert.equal(mfa.included, 'yes');
  assert.equal(mfa.featureName, 'MFA enforced for every user');
  assert.equal(mfa.planId, 'p2');
});

test('a feature that maps to no standard is not evidence for anything', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'p2' }],
    features: FEATURES,
    values: VALUES,
    plans: PLANS,
  });
  const evidence = evidenceForStandards(gets, FEATURES);
  assert.ok(!evidence.some((e) => e.featureName === 'Business Premium licensing'));
});
