import assert from 'node:assert/strict';
import test from 'node:test';

import {
  STATES,
  snapshotSteps,
  progress,
  byOwner,
  byStage,
  completionReport,
} from '../src/domain/onboarding.js';

const ROLES = [
  { id: 'r1', name: 'Account Manager', position: 10 },
  { id: 'r2', name: 'Engineer', position: 30 },
  { id: 'r3', name: 'Service Desk', position: 50 },
];

const TEMPLATE = [
  { id: 't1', stage: 'Commercial', position: 10, title: 'Confirm the plan and the sites', required: true, roleId: 'r1' },
  { id: 't2', stage: 'Technical', position: 20, title: 'Deploy the RMM agent', required: true, roleId: 'r2', standardId: 's-managed' },
  { id: 't3', stage: 'Technical', position: 30, title: 'Document the network', required: true, roleId: 'r2' },
  { id: 't4', stage: 'Technical', position: 40, title: 'Order spare laptop', required: false, roleId: 'r2' },
  { id: 't5', stage: 'Handover', position: 50, title: 'Brief the service desk', required: true, roleId: 'r3' },
];

test('the four states are the ones a step can actually be in', () => {
  assert.deepEqual(STATES, ['pending', 'done', 'skipped', 'blocked']);
});

test('a run snapshots the template and renumbers from one', () => {
  const steps = snapshotSteps(TEMPLATE);
  assert.equal(steps.length, 5);
  assert.deepEqual(steps.map((s) => s.position), [1, 2, 3, 4, 5]);
  assert.equal(steps[0].title, 'Confirm the plan and the sites');
  assert.equal(steps[1].standardId, 's-managed');
  assert.ok(steps.every((s) => s.state === 'pending'));
});

test('a step deleted from the template after the run started is not snapshotted', () => {
  const steps = snapshotSteps([...TEMPLATE, { id: 't6', position: 60, title: 'Gone', deletedAt: '2026-11-01' }]);
  assert.equal(steps.length, 5);
});

test('complete means every required step is settled, not every box ticked', () => {
  const steps = snapshotSteps(TEMPLATE).map((step) => ({
    ...step,
    state: step.required ? 'done' : 'pending',
  }));

  const result = progress(steps);
  assert.equal(result.requiredOutstanding, 0);
  assert.equal(result.complete, true);
  assert.equal(result.pending, 1, 'the optional spare laptop is still outstanding');
  assert.equal(result.percent, 80);
});

test('a skipped step is settled and a blocked one is not', () => {
  const base = snapshotSteps(TEMPLATE);
  const skipped = progress(base.map((s, i) => ({ ...s, state: i === 0 ? 'skipped' : 'done' })));
  const blocked = progress(base.map((s, i) => ({ ...s, state: i === 0 ? 'blocked' : 'done' })));

  assert.equal(skipped.complete, true);
  assert.equal(blocked.complete, false);
  assert.equal(blocked.requiredOutstanding, 1);
  assert.equal(blocked.blocked, 1);
});

test('an onboarding nobody has started is not complete', () => {
  assert.equal(progress(snapshotSteps(TEMPLATE)).complete, false);
  assert.equal(progress([]).complete, false, 'and neither is an empty one');
});

test('a step with nobody against it is counted, because it is the one that does not happen', () => {
  const steps = snapshotSteps([...TEMPLATE, { id: 't7', position: 70, title: 'Orphan step' }]);
  assert.equal(progress(steps).unassigned, 1);
});

test('the work is grouped by who owes it, in role order', () => {
  const steps = snapshotSteps(TEMPLATE);
  const buckets = byOwner(steps, ROLES);

  assert.deepEqual(buckets.map((b) => b.name), ['Account Manager', 'Engineer', 'Service Desk']);
  assert.equal(buckets[1].total, 3);
  assert.equal(buckets[1].outstanding, 3);
});

test('steps with no role land under nobody assigned, not under the first role', () => {
  const steps = snapshotSteps([...TEMPLATE, { id: 't7', position: 70, title: 'Orphan step' }]);
  const buckets = byOwner(steps, ROLES);
  const orphan = buckets.find((b) => b.name === 'Nobody assigned');
  assert.ok(orphan);
  assert.equal(orphan.total, 1);
});

test('stages carry their own progress', () => {
  const steps = snapshotSteps(TEMPLATE).map((s) => ({
    ...s,
    state: s.stage === 'Commercial' ? 'done' : 'pending',
  }));
  const stages = byStage(steps);

  const commercial = stages.find((s) => s.stage === 'Commercial');
  assert.equal(commercial.progress.percent, 100);
  const technical = stages.find((s) => s.stage === 'Technical');
  assert.equal(technical.progress.percent, 0);
});

test('the completion report says what was deliberately not done, and why', () => {
  const steps = snapshotSteps(TEMPLATE).map((step) => {
    if (step.title === 'Order spare laptop') {
      return { ...step, state: 'skipped', note: 'Client supplies their own hardware.' };
    }
    if (step.title === 'Document the network') {
      return { ...step, state: 'blocked', note: 'Waiting on the comms cupboard key.' };
    }
    return { ...step, state: 'done' };
  });

  const report = completionReport(
    { id: 'o1', clientId: 'c1', name: 'Bourkes onboarding', status: 'in_progress' },
    steps,
    ROLES,
  );

  assert.equal(report.progress.complete, false, 'a blocked required step is not complete');
  assert.equal(report.skipped.length, 1);
  assert.equal(report.skipped[0].note, 'Client supplies their own hardware.');
  assert.equal(report.blocked.length, 1);
  assert.equal(report.blocked[0].note, 'Waiting on the comms cupboard key.');
  assert.equal(report.roles.length, 3);
});

test('a finished onboarding with a skipped step is complete with exceptions, not just complete', () => {
  const steps = snapshotSteps(TEMPLATE).map((step) => (
    step.required
      ? { ...step, state: 'done' }
      : { ...step, state: 'skipped', note: 'Not needed here.' }
  ));

  const report = completionReport({ id: 'o1', status: 'complete' }, steps, ROLES);
  assert.equal(report.progress.complete, true);
  assert.equal(report.completeWithExceptions, true);
  assert.equal(report.outstanding.length, 0);
});

test('outstanding work lists the required steps first', () => {
  const steps = snapshotSteps(TEMPLATE);
  const report = completionReport({ id: 'o1' }, steps, ROLES);
  assert.equal(report.outstanding[0].required, true);
  assert.equal(report.outstanding.at(-1).title, 'Order spare laptop');
});
