import assert from 'node:assert/strict';
import test, { describe, it } from 'node:test';

import {
  INCLUSION,
  strongest,
  buildMatrix,
  whatClientGets,
  matrixSummary,
  evidenceForStandards,
  inclusiveness,
  orderPlansByInclusiveness,
  orderPlansAsEntered,
  comparableRows,
  staircaseRows,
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

// --- the staircase ----------------------------------------------------------
//
// A matrix reads properly when the plan that includes least is on the left
// and the ticks stack down from the top.

const STAIR_PLANS = [
  // Deliberately entered in the wrong order, biggest first.
  { id: 'ultimate', name: 'Ultimate', position: 10 },
  { id: 'core', name: 'Core', position: 20 },
  { id: 'complete', name: 'Complete', position: 30 },
];

const STAIR_FEATURES = [
  { id: 'f1', name: 'Monitoring', groupId: 'g', position: 10 },
  { id: 'f2', name: 'Application whitelisting', groupId: 'g', position: 20 },
  { id: 'f3', name: 'Managed EDR', groupId: 'g', position: 30 },
  { id: 'f4', name: 'Helpdesk', groupId: 'g', position: 40 },
];

const STAIR_VALUES = [
  // Monitoring: everywhere.
  { planId: 'core', featureId: 'f1', included: 'yes' },
  { planId: 'complete', featureId: 'f1', included: 'yes' },
  { planId: 'ultimate', featureId: 'f1', included: 'yes' },
  // Whitelisting: Ultimate only.
  { planId: 'core', featureId: 'f2', included: 'no' },
  { planId: 'complete', featureId: 'f2', included: 'no' },
  { planId: 'ultimate', featureId: 'f2', included: 'yes' },
  // EDR: Complete and Ultimate.
  { planId: 'core', featureId: 'f3', included: 'no' },
  { planId: 'complete', featureId: 'f3', included: 'yes' },
  { planId: 'ultimate', featureId: 'f3', included: 'yes' },
  // Helpdesk: PAYG on Core, included above.
  { planId: 'core', featureId: 'f4', included: 'payg' },
  { planId: 'complete', featureId: 'f4', included: 'yes' },
  { planId: 'ultimate', featureId: 'f4', included: 'yes' },
];

const STAIR = {
  plans: STAIR_PLANS,
  groups: [{ id: 'g', name: 'Everything', position: 10 }],
  features: STAIR_FEATURES,
  values: STAIR_VALUES,
};

test('the plan that includes least goes on the left', () => {
  const matrix = buildMatrix(STAIR);
  assert.deepEqual(matrix.plans.map((p) => p.name), ['Core', 'Complete', 'Ultimate']);
});

test('the ticks stack down from the top', () => {
  const matrix = buildMatrix(STAIR);
  const rows = matrix.groups[0].rows;

  assert.deepEqual(rows.map((r) => r.name), [
    'Monitoring',               // every plan
    'Helpdesk',                 // first tick at Complete, and PAYG on Core
    'Managed EDR',              // first tick at Complete
    'Application whitelisting', // Ultimate only
  ]);
});

test('each row reads as a run of ticks with nothing after it', () => {
  const matrix = buildMatrix(STAIR);
  const shape = matrix.groups[0].rows
    .map((row) => row.cells.map((c) => (c.included === 'yes' ? 1 : 0)).join(''));

  assert.deepEqual(shape, ['111', '011', '011', '001']);
  // Once a row starts ticking it never stops, and each row starts no earlier
  // than the one above. That is the staircase.
  for (const li of shape) assert.match(li, /^0*1*$/);
  const starts = shape.map((li) => li.indexOf('1'));
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

test('the cells follow the columns, so nothing lands under the wrong plan', () => {
  const matrix = buildMatrix(STAIR);
  const planIds = matrix.plans.map((p) => p.id);
  for (const row of matrix.groups[0].rows) {
    assert.deepEqual(row.cells.map((c) => c.planId), planIds);
  }
});

test('a row included nowhere falls to the bottom', () => {
  const matrix = buildMatrix({
    ...STAIR,
    features: [...STAIR_FEATURES, { id: 'f5', name: 'Nothing has this', groupId: 'g', position: 5 }],
    values: [...STAIR_VALUES, { planId: 'core', featureId: 'f5', included: 'no' }],
  });
  assert.equal(matrix.groups[0].rows.at(-1).name, 'Nothing has this');
});

test('between two rows on the same step, the stronger one is higher', () => {
  const matrix = buildMatrix(STAIR);
  const rows = matrix.groups[0].rows.map((r) => r.name);
  // Helpdesk and EDR both start ticking at Complete, but Helpdesk is PAYG on
  // Core rather than a flat no.
  assert.ok(rows.indexOf('Helpdesk') < rows.indexOf('Managed EDR'));
});

test('rows are only sorted inside their band, never across one', () => {
  const matrix = buildMatrix({
    ...STAIR,
    groups: [
      { id: 'g', name: 'Everything', position: 20 },
      { id: 'sec', name: 'Security', position: 10 },
    ],
    features: [...STAIR_FEATURES, { id: 'f6', name: 'MFA', groupId: 'sec', position: 10 }],
    values: [...STAIR_VALUES, { planId: 'core', featureId: 'f6', included: 'no' }],
  });

  assert.deepEqual(matrix.groups.map((g) => g.name), ['Security', 'Everything']);
  assert.deepEqual(matrix.groups[0].rows.map((r) => r.name), ['MFA']);
  assert.equal(matrix.groups[1].rows[0].name, 'Monitoring',
    'a row included everywhere does not jump out of its band to the top');
});

test('as entered leaves both the columns and the rows alone', () => {
  const matrix = buildMatrix({ ...STAIR, sort: 'entered' });
  assert.deepEqual(matrix.plans.map((p) => p.name), ['Ultimate', 'Core', 'Complete']);
  assert.deepEqual(matrix.groups[0].rows.map((r) => r.name), [
    'Monitoring', 'Application whitelisting', 'Managed EDR', 'Helpdesk',
  ]);
});

test('inclusiveness counts ticks first and softer answers second', () => {
  const matrix = buildMatrix({ ...STAIR, sort: 'entered' });
  const rows = matrix.groups[0].rows;
  assert.deepEqual(inclusiveness('core', rows), { included: 1, available: 1 });
  assert.deepEqual(inclusiveness('complete', rows), { included: 3, available: 0 });
  assert.deepEqual(inclusiveness('ultimate', rows), { included: 4, available: 0 });
});

test('two plans that include the same number keep the order somebody set', () => {
  const plans = [
    { id: 'b', name: 'Bravo', position: 10 },
    { id: 'a', name: 'Alpha', position: 20 },
  ];
  const ordered = orderPlansByInclusiveness(plans, [
    {
      cells: [
        { planId: 'a', included: 'yes', decided: true },
        { planId: 'b', included: 'yes', decided: true },
      ],
    },
  ]);
  assert.deepEqual(ordered.map((p) => p.name), ['Bravo', 'Alpha']);
});

test('an empty matrix sorts without falling over', () => {
  const matrix = buildMatrix({ plans: [], groups: [], features: [], values: [] });
  assert.equal(matrix.plans.length, 0);
  assert.equal(matrix.groups.length, 0);
  assert.deepEqual(staircaseRows([], []), []);
  assert.deepEqual(orderPlansByInclusiveness([], []), []);
});

// --- plan groups never interleave -------------------------------------------

const GROUPED_PLANS = [
  // Legacy carries more than Core, so an inclusiveness sort alone would put
  // it in the middle of the current plans.
  { id: 'legacy', name: 'Legacy Premium', position: 10, planGroupId: 'lg', planGroupPosition: 20 },
  { id: 'core', name: 'MSP Core', position: 10, planGroupId: 'cu', planGroupPosition: 10 },
  { id: 'gov', name: 'MSP Complete + Governance', position: 30, planGroupId: 'cu', planGroupPosition: 10 },
  { id: 'complete', name: 'MSP Complete', position: 20, planGroupId: 'cu', planGroupPosition: 10 },
];

const GROUPED_FEATURES = [
  { id: 'a', name: 'Monitoring', groupId: 'b', position: 10 },
  { id: 'b', name: 'Helpdesk', groupId: 'b', position: 20 },
  { id: 'c', name: 'Managed EDR', groupId: 'b', position: 30 },
  { id: 'd', name: 'Whitelisting', groupId: 'b', position: 40 },
];

const GROUPED_VALUES = [
  { planId: 'core', featureId: 'a', included: 'yes' },
  { planId: 'complete', featureId: 'a', included: 'yes' },
  { planId: 'gov', featureId: 'a', included: 'yes' },
  { planId: 'legacy', featureId: 'a', included: 'yes' },

  { planId: 'core', featureId: 'b', included: 'payg' },
  { planId: 'complete', featureId: 'b', included: 'yes' },
  { planId: 'gov', featureId: 'b', included: 'yes' },
  { planId: 'legacy', featureId: 'b', included: 'yes' },

  { planId: 'core', featureId: 'c', included: 'no' },
  { planId: 'complete', featureId: 'c', included: 'yes' },
  { planId: 'gov', featureId: 'c', included: 'yes' },
  { planId: 'legacy', featureId: 'c', included: 'no' },

  { planId: 'core', featureId: 'd', included: 'no' },
  { planId: 'complete', featureId: 'd', included: 'no' },
  { planId: 'gov', featureId: 'd', included: 'yes' },
  { planId: 'legacy', featureId: 'd', included: 'no' },
];

const GROUPED = {
  plans: GROUPED_PLANS,
  groups: [{ id: 'b', name: 'Everything', position: 10 }],
  features: GROUPED_FEATURES,
  values: GROUPED_VALUES,
};

test('current plans stand together and legacy plans stand together', () => {
  const matrix = buildMatrix(GROUPED);
  assert.deepEqual(matrix.plans.map((p) => p.planGroupId), ['cu', 'cu', 'cu', 'lg']);
});

test('inside a group the staircase still runs least to most', () => {
  const matrix = buildMatrix(GROUPED);
  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Core', 'MSP Complete', 'MSP Complete + Governance', 'Legacy Premium',
  ]);
});

test('as entered follows the position on each plan, group by group', () => {
  const matrix = buildMatrix({ ...GROUPED, sort: 'entered' });
  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Core', 'MSP Complete', 'MSP Complete + Governance', 'Legacy Premium',
  ]);
});

test('changing a position moves the column, and only within its group', () => {
  const moved = GROUPED_PLANS.map((p) => (p.id === 'gov' ? { ...p, position: 5 } : p));
  const matrix = buildMatrix({ ...GROUPED, plans: moved, sort: 'entered' });
  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Complete + Governance', 'MSP Core', 'MSP Complete', 'Legacy Premium',
  ]);
  assert.equal(matrix.plans.at(-1).planGroupId, 'lg', 'the legacy plan does not move into the gap');
});

test('a plan in no group goes last rather than pushing the real ones right', () => {
  const matrix = buildMatrix({
    ...GROUPED,
    plans: [{ id: 'loose', name: 'Unfiled', position: 1 }, ...GROUPED_PLANS],
  });
  assert.equal(matrix.plans.at(-1).name, 'Unfiled');
});

test('the order somebody set is returned as given when nothing distinguishes the plans', () => {
  const plans = [
    { id: 'b', name: 'Bravo', position: 20, planGroupId: 'g', planGroupPosition: 10 },
    { id: 'a', name: 'Alpha', position: 10, planGroupId: 'g', planGroupPosition: 10 },
  ];
  assert.deepEqual(orderPlansAsEntered(plans).map((p) => p.name), ['Alpha', 'Bravo']);
});

test('a plan nobody has filled in keeps its place instead of being read as empty', () => {
  // Governance is third by position and has no decided cells at all. Ranking
  // it as the least inclusive would throw it to the far left.
  const matrix = buildMatrix({
    ...GROUPED,
    values: GROUPED_VALUES.filter((v) => v.planId !== 'gov'),
  });

  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Core', 'MSP Complete', 'MSP Complete + Governance', 'Legacy Premium',
  ]);
});

test('once it has answers it sorts by them like everything else', () => {
  const matrix = buildMatrix({
    ...GROUPED,
    plans: GROUPED_PLANS.map((p) => (p.id === 'gov' ? { ...p, position: 5 } : p)),
  });
  // Entered first by position, but it includes the most, so it ends up last.
  assert.equal(matrix.plans.at(-2).name, 'MSP Complete + Governance');
});

test('two unfilled plans keep their order relative to each other', () => {
  const matrix = buildMatrix({ ...GROUPED, values: [] });
  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Core', 'MSP Complete', 'MSP Complete + Governance', 'Legacy Premium',
  ]);
});

// --- what a client gets on top of their plan --------------------------------
//
// Glyn's example: every current plan says no to workstation setups, and one
// client bought it as an add-on.

const SETUP_PLANS = [
  { id: 'core', name: 'MSP Core', position: 10 },
  { id: 'complete', name: 'MSP Complete', position: 20 },
  { id: 'gov', name: 'MSP Complete + Governance', position: 30 },
];

const SETUP_FEATURES = [
  { id: 'setup', name: 'Workstation setup', position: 10 },
  { id: 'ooh', name: 'Out of hours support', position: 20 },
  { id: 'mon', name: 'Monitoring', position: 30 },
];

const SETUP_VALUES = [
  { planId: 'core', featureId: 'setup', included: 'no' },
  { planId: 'complete', featureId: 'setup', included: 'no' },
  { planId: 'gov', featureId: 'setup', included: 'no' },
  { planId: 'core', featureId: 'ooh', included: 'no' },
  { planId: 'complete', featureId: 'ooh', included: 'addon' },
  { planId: 'gov', featureId: 'ooh', included: 'addon' },
  { planId: 'core', featureId: 'mon', included: 'yes' },
  { planId: 'complete', featureId: 'mon', included: 'yes' },
  { planId: 'gov', featureId: 'mon', included: 'yes' },
];

function gets(overrides = [], planIds = ['complete']) {
  return whatClientGets({
    clientPlans: planIds.map((planId) => ({ planId })),
    features: SETUP_FEATURES,
    values: SETUP_VALUES,
    plans: SETUP_PLANS,
    overrides,
  });
}

test('with no override the client gets exactly what the plan says', () => {
  const setup = gets().find((g) => g.featureId === 'setup');
  assert.equal(setup.included, 'no');
  assert.equal(setup.origin, 'plan');
  assert.equal(setup.fromPlanName, 'MSP Complete');
});

test('an override turns a cross into a tick for this client only', () => {
  const setup = gets([{
    id: 'o1', featureId: 'setup', included: 'yes',
    reason: 'Bought the Add-New add-on in January.',
  }]).find((g) => g.featureId === 'setup');

  assert.equal(setup.included, 'yes');
  assert.equal(setup.origin, 'override');
  assert.equal(setup.reason, 'Bought the Add-New add-on in January.');
});

test('the plan answer stays visible beside the override', () => {
  const setup = gets([{ id: 'o1', featureId: 'setup', included: 'yes', reason: 'Add-on.' }])
    .find((g) => g.featureId === 'setup');

  assert.equal(setup.plan.included, 'no',
    'the row still says what the plan says, because that is the interesting part');
  assert.equal(setup.plan.fromPlanName, 'MSP Complete');
});

test('an override can take something away as well as add it', () => {
  const mon = gets([{
    id: 'o2', featureId: 'mon', included: 'no',
    reason: 'They run their own monitoring and asked us not to.',
  }]).find((g) => g.featureId === 'mon');

  assert.equal(mon.included, 'no');
  assert.equal(mon.plan.included, 'yes');
  assert.equal(mon.origin, 'override');
});

test('an override only touches the row it names', () => {
  const all = gets([{ id: 'o1', featureId: 'setup', included: 'yes', reason: 'Add-on.' }]);
  assert.equal(all.find((g) => g.featureId === 'ooh').origin, 'plan');
  assert.equal(all.find((g) => g.featureId === 'mon').origin, 'plan');
});

test('an override on a row no plan decided still reads as a decision', () => {
  const only = whatClientGets({
    clientPlans: [{ planId: 'core' }],
    features: [{ id: 'new', name: 'Something new', position: 10 }],
    values: [],
    plans: SETUP_PLANS,
    overrides: [{ id: 'o3', featureId: 'new', included: 'yes', reason: 'Agreed separately.' }],
  })[0];

  assert.equal(only.included, 'yes');
  assert.equal(only.origin, 'override');
  assert.equal(only.plan.decided, false, 'and the plan still says nobody decided');
});

test('a row nobody decided and nobody overrode is undecided, not a cross', () => {
  const none = whatClientGets({
    clientPlans: [{ planId: 'core' }],
    features: [{ id: 'new', name: 'Something new', position: 10 }],
    values: [],
    plans: SETUP_PLANS,
  })[0];

  assert.equal(none.included, null);
  assert.equal(none.decided, false);
  assert.equal(none.origin, 'none');
});

test('an override with no value is ignored rather than blanking the row', () => {
  const setup = gets([{ id: 'o1', featureId: 'setup', included: null, reason: 'x' }])
    .find((g) => g.featureId === 'setup');
  assert.equal(setup.origin, 'plan');
  assert.equal(setup.included, 'no');
});

test('an overridden inclusion is evidence for its standard like any other', () => {
  const result = whatClientGets({
    clientPlans: [{ planId: 'core' }],
    features: [{ id: 'mfa', name: 'MFA', position: 10, standardId: 's-mfa' }],
    values: [{ planId: 'core', featureId: 'mfa', included: 'no' }],
    plans: SETUP_PLANS,
    overrides: [{ id: 'o4', featureId: 'mfa', included: 'yes', reason: 'Bought separately.' }],
  });
  const evidence = evidenceForStandards(result, [{ id: 'mfa', name: 'MFA' }]);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].included, 'yes');
});

test('the out of hours add-on reads as an add-on until somebody buys it', () => {
  const before = gets().find((g) => g.featureId === 'ooh');
  assert.equal(before.included, 'addon');
  assert.equal(before.origin, 'plan');

  const after = gets([{
    id: 'o5', featureId: 'ooh', included: 'yes',
    reason: 'Out of Hours add-on purchased.', note: 'From 1 March 2026.',
  }]).find((g) => g.featureId === 'ooh');

  assert.equal(after.included, 'yes');
  assert.equal(after.note, 'From 1 March 2026.');
  assert.equal(after.plan.included, 'addon');
});

// --- one undecided cell must not reorder the columns ------------------------

test('a plan is not ranked lower for a row nobody has decided on it', () => {
  // Glyn's real case: Governance is the most inclusive plan, but the monthly
  // report had not been decided for it, so counting that row put it first.
  const plans = [
    { id: 'core', name: 'MSP Core', position: 10, planGroupId: 'cu', planGroupPosition: 10 },
    { id: 'complete', name: 'MSP Complete', position: 20, planGroupId: 'cu', planGroupPosition: 10 },
    { id: 'gov', name: 'MSP Complete + Governance', position: 30, planGroupId: 'cu', planGroupPosition: 10 },
  ];
  const features = [
    { id: 'a', name: 'IT Maintenance', groupId: 'b', position: 10 },
    { id: 'b', name: 'Patch Management', groupId: 'b', position: 20 },
    { id: 'c', name: 'Monthly report', groupId: 'b', position: 30 },
  ];
  const values = [
    { planId: 'core', featureId: 'a', included: 'yes' },
    { planId: 'complete', featureId: 'a', included: 'yes' },
    { planId: 'gov', featureId: 'a', included: 'yes' },
    { planId: 'core', featureId: 'b', included: 'yes' },
    { planId: 'complete', featureId: 'b', included: 'yes' },
    { planId: 'gov', featureId: 'b', included: 'yes' },
    // Governance has no answer here.
    { planId: 'core', featureId: 'c', included: 'yes' },
    { planId: 'complete', featureId: 'c', included: 'yes' },
  ];

  const matrix = buildMatrix({ plans, groups: [{ id: 'b', name: 'Managed', position: 10 }], features, values });
  assert.deepEqual(matrix.plans.map((p) => p.name), [
    'MSP Core', 'MSP Complete', 'MSP Complete + Governance',
  ]);
});

test('once it is decided, a genuinely more inclusive plan still sorts right', () => {
  const plans = [
    { id: 'gov', name: 'Governance', position: 10, planGroupId: 'cu', planGroupPosition: 10 },
    { id: 'core', name: 'Core', position: 20, planGroupId: 'cu', planGroupPosition: 10 },
  ];
  const features = [
    { id: 'a', name: 'Shared', groupId: 'b', position: 10 },
    { id: 'b', name: 'Governance only', groupId: 'b', position: 20 },
  ];
  const values = [
    { planId: 'core', featureId: 'a', included: 'yes' },
    { planId: 'gov', featureId: 'a', included: 'yes' },
    { planId: 'core', featureId: 'b', included: 'no' },
    { planId: 'gov', featureId: 'b', included: 'yes' },
  ];

  const matrix = buildMatrix({ plans, groups: [{ id: 'b', name: 'B', position: 10 }], features, values });
  assert.deepEqual(matrix.plans.map((p) => p.name), ['Core', 'Governance']);
});

test('comparable rows are the ones every plan has an answer for', () => {
  const plans = [{ id: 'a' }, { id: 'b' }];
  const rows = [
    { name: 'both', cells: [{ planId: 'a', decided: true }, { planId: 'b', decided: true }] },
    { name: 'one', cells: [{ planId: 'a', decided: true }, { planId: 'b', decided: false }] },
    { name: 'neither', cells: [{ planId: 'a', decided: false }, { planId: 'b', decided: false }] },
  ];
  assert.deepEqual(comparableRows(plans, rows).map((r) => r.name), ['both']);
});

test('with one plan every row is comparable, because there is nothing to compare', () => {
  const rows = [{ name: 'x', cells: [{ planId: 'a', decided: false }] }];
  assert.deepEqual(comparableRows([{ id: 'a' }], rows).map((r) => r.name), ['x']);
});

test('when nothing is fully decided the columns keep the order somebody set', () => {
  const plans = [
    { id: 'b', name: 'Bravo', position: 10, planGroupId: 'g', planGroupPosition: 10 },
    { id: 'a', name: 'Alpha', position: 20, planGroupId: 'g', planGroupPosition: 10 },
  ];
  const matrix = buildMatrix({
    plans,
    groups: [{ id: 'x', name: 'X', position: 10 }],
    features: [{ id: 'f', name: 'F', groupId: 'x', position: 10 }],
    values: [{ planId: 'a', featureId: 'f', included: 'yes' }],
  });
  assert.deepEqual(matrix.plans.map((p) => p.name), ['Bravo', 'Alpha']);
});

// --- project: out of scope, and quoted --------------------------------------

test('project is one of the values a cell can hold', () => {
  assert.deepEqual(INCLUSION, ['yes', 'no', 'optional', 'addon', 'payg', 'quoted', 'project']);
});

test('project beats a cross and loses to everything that is obtainable sooner', () => {
  assert.equal(strongest([{ included: 'no' }, { included: 'project' }]).included, 'project');
  assert.equal(strongest([{ included: 'project' }, { included: 'quoted' }]).included, 'quoted');
  assert.equal(strongest([{ included: 'project' }, { included: 'yes' }]).included, 'yes');
});

test('a client on two plans gets the better answer when one calls it a project', () => {
  const gets = whatClientGets({
    clientPlans: [{ planId: 'core' }, { planId: 'complete' }],
    features: [{ id: 'f', name: 'Workstation refresh' }],
    values: [
      { planId: 'core', featureId: 'f', included: 'project' },
      { planId: 'complete', featureId: 'f', included: 'addon' },
    ],
    plans: [{ id: 'core', name: 'Core' }, { id: 'complete', name: 'Complete' }],
  });
  assert.equal(gets[0].included, 'addon');
  assert.equal(gets[0].fromPlanName, 'Complete');
});

// --- the group a row belongs to, added 25/11/2026 ---------------------------
//
// The client Security section asks the same rows a narrower question, so
// each row has to say which group of the matrix it came from. Without it
// the section would have to match on a group called "Security", which is
// a rule in the code pretending to be a decision somebody made.

describe('whatClientGets carries the group', () => {
  const plans = [{ id: 'p1', name: 'Complete' }];
  const clientPlans = [{ planId: 'p1', endedOn: null }];
  const features = [
    { id: 'f1', name: 'Endpoint Protection', groupId: 'g-sec', groupName: 'Security', position: 1 },
    { id: 'f2', name: 'Monthly reporting', groupId: 'g-rep', groupName: 'Reporting', position: 2 },
  ];
  const values = [
    { planId: 'p1', featureId: 'f1', included: 'yes' },
    { planId: 'p1', featureId: 'f2', included: 'no' },
  ];

  it('names the group on every row', () => {
    const rows = whatClientGets({ clientPlans, features, values, plans });
    assert.deepEqual(rows.map((r) => r.groupId), ['g-sec', 'g-rep']);
    assert.equal(rows[0].groupName, 'Security');
  });

  it('keeps the group on a row the client overrides', () => {
    const rows = whatClientGets({
      clientPlans, features, values, plans,
      overrides: [{ featureId: 'f1', included: 'no', reason: 'They run their own' }],
    });
    const edr = rows.find((r) => r.featureId === 'f1');
    assert.equal(edr.origin, 'override');
    assert.equal(edr.groupId, 'g-sec');
    // And the plan's answer survives beside the override, which is what
    // the Security section shows as "the plan says included".
    assert.equal(edr.plan.included, 'yes');
  });

  it('leaves the group null when a feature is in none', () => {
    const rows = whatClientGets({
      clientPlans, plans, values: [],
      features: [{ id: 'f3', name: 'Unfiled', position: 1 }],
    });
    assert.equal(rows[0].groupId, null);
    assert.equal(rows[0].decided, false);
  });
});

// How often, and how late it can run before the service record says
// overdue. Both live on the cell, both travel with it, and zero grace is
// a real answer that must not read as "nobody said".
describe('the period and its grace ride on the cell', () => {
  const PERIODIC = [
    { planId: 'p1', featureId: 'f2', included: 'yes', cadence: 'quarterly' },
    { planId: 'p2', featureId: 'f2', included: 'yes', cadence: 'monthly', graceDays: 0 },
    { planId: 'p2', featureId: 'f3', included: 'yes' },
  ];

  it('carries how often on a cell that has one', () => {
    const matrix = buildMatrix({
      plans: PLANS, groups: GROUPS, features: FEATURES, values: PERIODIC,
    });
    const row = matrix.groups
      .flatMap((g) => g.rows)
      .find((r) => r.featureId === 'f2');
    assert.equal(row.cells[0].cadence, 'quarterly');
    assert.equal(row.cells[1].cadence, 'monthly');
  });

  it('keeps a grace of zero apart from nobody having said', () => {
    const matrix = buildMatrix({
      plans: PLANS, groups: GROUPS, features: FEATURES, values: PERIODIC,
    });
    const row = matrix.groups
      .flatMap((g) => g.rows)
      .find((r) => r.featureId === 'f2');
    // p1 said quarterly and nothing about grace: that is the default.
    assert.equal(row.cells[0].graceDays, null);
    // p2 said none, which is a decision and not an absence.
    assert.equal(row.cells[1].graceDays, 0);
  });

  it('says nothing on a cell nobody has decided', () => {
    const matrix = buildMatrix({
      plans: PLANS, groups: GROUPS, features: FEATURES, values: PERIODIC,
    });
    const row = matrix.groups
      .flatMap((g) => g.rows)
      .find((r) => r.featureId === 'f1');
    assert.equal(row.cells[0].cadence, null);
    assert.equal(row.cells[0].graceDays, null);
    assert.equal(row.cells[0].decided, false);
  });

  it('hands both to the client through their plan', () => {
    const gets = whatClientGets({
      clientPlans: [{ planId: 'p2' }],
      plans: PLANS,
      features: FEATURES,
      values: PERIODIC,
    });
    const mfa = gets.find((f) => f.featureId === 'f2');
    assert.equal(mfa.cadence, 'monthly');
    assert.equal(mfa.graceDays, 0);
  });

  it('an override answers whether, so the period survives it', () => {
    const gets = whatClientGets({
      clientPlans: [{ planId: 'p2' }],
      plans: PLANS,
      features: FEATURES,
      values: PERIODIC,
      overrides: [{ featureId: 'f2', included: 'no', reason: 'they do it themselves' }],
    });
    const mfa = gets.find((f) => f.featureId === 'f2');
    assert.equal(mfa.included, 'no');
    assert.equal(mfa.origin, 'override');
    assert.equal(mfa.cadence, 'monthly');
    assert.equal(mfa.graceDays, 0);
  });
});
