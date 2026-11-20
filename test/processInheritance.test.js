import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  describeDivergence,
  divergence,
  impactOfTemplateStepChange,
  resolveProcess,
  runProgress,
  snapshotFor,
  stepsToFollow,
} from '../src/domain/processInheritance.js';

// The Lindentech standard: spaced by ten so a client can insert between.
const standard = [
  { id: 's1', position: 10, title: 'Create the account in Entra', detail: 'Use the starter template', required: true },
  { id: 's2', position: 20, title: 'Assign a licence', detail: 'Business Premium', required: true },
  { id: 's3', position: 30, title: 'Enrol the device in Ninja', detail: null, required: true },
  { id: 's4', position: 40, title: 'Send the welcome email', detail: null, required: false },
];

describe('a client who follows the standard', () => {
  const resolved = resolveProcess(standard, []);

  it('gets every standard step, in order, marked standard', () => {
    assert.equal(resolved.length, 4);
    assert.deepEqual(resolved.map((s) => s.title), standard.map((s) => s.title));
    assert.ok(resolved.every((s) => s.origin === 'standard'));
  });

  it('says so plainly rather than in four numbers', () => {
    assert.equal(divergence(resolved).identical, true);
    assert.equal(describeDivergence(resolved), 'Follows the Lindentech standard exactly.');
  });

  // The whole reason overrides are stored as deltas rather than copies.
  it('picks up a change to the standard with no client row touched', () => {
    const edited = standard.map((s) => (s.id === 's2' ? { ...s, title: 'Assign an E3 licence' } : s));
    const after = resolveProcess(edited, []);
    assert.equal(after[1].title, 'Assign an E3 licence');
    assert.equal(after[1].origin, 'standard');
  });
});

describe('a client who does one step differently', () => {
  const clientSteps = [{
    id: 'c1',
    templateStepId: 's2',
    action: 'override',
    title: 'Assign an E5 licence',
    detail: 'They bought E5 directly',
    reason: 'They buy E5 through their own agreement',
    decidedAt: '2026-11-20T01:00:00Z',
  }];
  const resolved = resolveProcess(standard, clientSteps);

  it('shows the client wording, marked as overridden', () => {
    const step = resolved.find((s) => s.templateStepId === 's2');
    assert.equal(step.origin, 'overridden');
    assert.equal(step.title, 'Assign an E5 licence');
  });

  // The thing that makes an override reviewable rather than a mystery.
  it('keeps the standard wording alongside it', () => {
    const step = resolved.find((s) => s.templateStepId === 's2');
    assert.equal(step.standard.title, 'Assign a licence');
    assert.equal(step.standard.detail, 'Business Premium');
  });

  it('carries the reason and who decided, because a divergence needs both', () => {
    const step = resolved.find((s) => s.templateStepId === 's2');
    assert.match(step.reason, /own agreement/);
    assert.ok(step.decidedAt);
  });

  it('leaves the other three steps inheriting', () => {
    assert.equal(resolved.filter((s) => s.origin === 'standard').length, 3);
  });

  // An override is a decision about that step, and nothing else.
  it('does not stop the other steps picking up standard changes', () => {
    const edited = standard.map((s) => (s.id === 's1' ? { ...s, title: 'Create the account in Entra ID' } : s));
    const after = resolveProcess(edited, clientSteps);
    assert.equal(after[0].title, 'Create the account in Entra ID');
    assert.equal(after[1].title, 'Assign an E5 licence');
  });

  it('keeps the standard wording when the override only changes the detail', () => {
    const resolvedDetail = resolveProcess(standard, [{
      id: 'c9', templateStepId: 's3', action: 'override',
      title: '', detail: 'Enrol through the client tenant', reason: 'separate Ninja org',
    }]);
    const step = resolvedDetail.find((s) => s.templateStepId === 's3');
    assert.equal(step.title, 'Enrol the device in Ninja');
    assert.equal(step.detail, 'Enrol through the client tenant');
  });
});

describe('a client who does not do a standard step', () => {
  const resolved = resolveProcess(standard, [{
    id: 'c2', templateStepId: 's3', action: 'remove',
    reason: 'They run their own RMM',
  }]);

  // "We deliberately do not do this" is worth seeing and is not the same as
  // the step never having existed.
  it('still shows the step, marked removed, with the standard wording', () => {
    const step = resolved.find((s) => s.templateStepId === 's3');
    assert.equal(step.origin, 'removed');
    assert.equal(step.title, 'Enrol the device in Ninja');
    assert.match(step.reason, /own RMM/);
  });

  it('leaves it out of what somebody actually ticks', () => {
    assert.equal(resolved.length, 4);
    assert.equal(stepsToFollow(resolved).length, 3);
    assert.equal(stepsToFollow(resolved).some((s) => s.templateStepId === 's3'), false);
  });
});

describe('a client with an extra step of their own', () => {
  const resolved = resolveProcess(standard, [{
    id: 'c3', templateStepId: null, action: 'extra',
    position: 25, title: 'Add to the site VPN', detail: 'Their engineers need it',
    reason: 'They have a site to site VPN we manage',
  }]);

  it('slots in at the right place between two standard steps', () => {
    assert.deepEqual(resolved.map((s) => s.title), [
      'Create the account in Entra',
      'Assign a licence',
      'Add to the site VPN',
      'Enrol the device in Ninja',
      'Send the welcome email',
    ]);
  });

  it('is marked extra, so it reads as this client and not as standard', () => {
    assert.equal(resolved[2].origin, 'extra');
    assert.equal(resolved[2].templateStepId, null);
  });

  it('does not appear for any other client', () => {
    assert.equal(resolveProcess(standard, []).length, 4);
  });
});

describe('a client doing all three at once', () => {
  const resolved = resolveProcess(standard, [
    { id: 'c1', templateStepId: 's2', action: 'override', title: 'Assign an E5 licence', reason: 'their own agreement' },
    { id: 'c2', templateStepId: 's3', action: 'remove', reason: 'they run their own RMM' },
    { id: 'c3', templateStepId: null, action: 'extra', position: 45, title: 'Notify their IT manager', reason: 'they asked' },
  ]);

  it('keeps the three kinds distinguishable', () => {
    const byOrigin = {};
    for (const step of resolved) byOrigin[step.origin] = (byOrigin[step.origin] ?? 0) + 1;
    assert.deepEqual(byOrigin, { standard: 2, overridden: 1, removed: 1, extra: 1 });
  });

  it('counts the divergence honestly', () => {
    const d = divergence(resolved);
    assert.equal(d.identical, false);
    assert.equal(d.changes, 3);
    // Removed steps are not part of what they follow.
    assert.equal(d.total, 4);
  });

  it('says it in words', () => {
    assert.equal(describeDivergence(resolved),
      '1 step done differently, 1 not done here, 1 extra');
  });
});

describe('impactOfTemplateStepChange', () => {
  // Answers "who is affected" before somebody edits a standard step.
  const clients = [
    { clientId: 'a', clientName: 'Artsource', clientProcessId: 'p1', steps: [] },
    { clientId: 'b', clientName: 'Blu Electrical', clientProcessId: 'p2', steps: [
      { templateStepId: 's2', action: 'override' },
    ] },
    { clientId: 'c', clientName: 'Campus Perth', clientProcessId: 'p3', steps: [
      { templateStepId: 's2', action: 'remove' },
    ] },
    { clientId: 'd', clientName: 'Derbarl Yerrigan', clientProcessId: 'p4', steps: [
      { templateStepId: 's1', action: 'override' },
    ] },
  ];

  it('separates who will see the change from who will not', () => {
    const impact = impactOfTemplateStepChange('s2', clients);
    assert.equal(impact.willChange, 2);
    assert.equal(impact.willNotChange, 2);
    assert.deepEqual(impact.inherits.map((r) => r.clientName), ['Artsource', 'Derbarl Yerrigan']);
    assert.deepEqual(impact.overridden.map((r) => r.clientName), ['Blu Electrical']);
    assert.deepEqual(impact.removed.map((r) => r.clientName), ['Campus Perth']);
  });

  it('counts everybody when nobody has overridden that step', () => {
    const impact = impactOfTemplateStepChange('s4', clients);
    assert.equal(impact.willChange, 4);
    assert.equal(impact.willNotChange, 0);
  });
});

describe('a checklist run', () => {
  const resolved = resolveProcess(standard, [
    { id: 'c2', templateStepId: 's3', action: 'remove', reason: 'they run their own RMM' },
  ]);
  const snapshot = snapshotFor(resolved);

  it('snapshots only what is actually followed, renumbered from one', () => {
    assert.equal(snapshot.length, 3);
    assert.deepEqual(snapshot.map((s) => s.position), [1, 2, 3]);
    assert.equal(snapshot.some((s) => s.title.includes('Ninja')), false);
  });

  // A template edited halfway through a run must not change what somebody
  // already ticked, nor add a step they never saw.
  it('is unaffected by a later edit to the standard', () => {
    const edited = [...standard, { id: 's5', position: 50, title: 'A brand new step', required: true }];
    const later = snapshotFor(resolveProcess(edited, []));
    assert.equal(later.length, 5);
    // The run started earlier still has its own three.
    assert.equal(snapshot.length, 3);
  });

  it('reports progress with ticked and skipped kept apart', () => {
    const progress = runProgress(snapshot, [
      { stepRef: snapshot[0].ref, tickedAt: new Date() },
      { stepRef: snapshot[1].ref, skippedAt: new Date(), skipReason: 'already licensed' },
    ]);
    assert.equal(progress.ticked, 1);
    assert.equal(progress.skipped, 1);
    assert.equal(progress.outstanding, 1);
    assert.equal(progress.percent, 67);
  });

  it('is complete when every required step is settled, ticked or skipped', () => {
    const items = snapshot.map((s, i) => (i === 2
      ? { stepRef: s.ref, skippedAt: new Date(), skipReason: 'not needed' }
      : { stepRef: s.ref, tickedAt: new Date() }));
    const progress = runProgress(snapshot, items);
    assert.equal(progress.complete, true);
    assert.equal(progress.requiredOutstanding, 0);
  });

  it('is not complete while a required step is untouched', () => {
    const progress = runProgress(snapshot, [{ stepRef: snapshot[0].ref, tickedAt: new Date() }]);
    assert.equal(progress.complete, false);
    assert.ok(progress.requiredOutstanding > 0);
  });

  it('does not call an empty run complete', () => {
    assert.equal(runProgress([], []).complete, false);
  });
});

describe('edge cases', () => {
  it('copes with a process that has no steps', () => {
    assert.deepEqual(resolveProcess([], []), []);
    assert.equal(describeDivergence([]), 'This process has no steps yet.');
  });

  it('copes with nothing at all', () => {
    assert.deepEqual(resolveProcess(undefined, undefined), []);
  });

  it('ignores an override pointing at a step that no longer exists', () => {
    // The standard step was deleted; the stale decision must not invent one.
    const resolved = resolveProcess(standard, [
      { id: 'c9', templateStepId: 'gone', action: 'override', title: 'Ghost', reason: 'x' },
    ]);
    assert.equal(resolved.length, 4);
    assert.equal(resolved.some((s) => s.title === 'Ghost'), false);
  });

  it('keeps a stable order when an extra shares a position with a standard step', () => {
    const steps = [{ id: 'c3', templateStepId: null, action: 'extra', position: 20, title: 'Extra at twenty', reason: 'x' }];
    const first = resolveProcess(standard, steps).map((s) => s.title);
    const second = resolveProcess(standard, steps).map((s) => s.title);
    assert.deepEqual(first, second);
    // Standard before extra at the same number.
    assert.equal(first[1], 'Assign a licence');
    assert.equal(first[2], 'Extra at twenty');
  });

  it('treats a client-only process, with no template, as all extra', () => {
    const resolved = resolveProcess([], [
      { id: 'x1', templateStepId: null, action: 'extra', position: 10, title: 'Their own step one', reason: 'client only' },
      { id: 'x2', templateStepId: null, action: 'extra', position: 20, title: 'Their own step two', reason: 'client only' },
    ]);
    assert.equal(resolved.length, 2);
    assert.ok(resolved.every((s) => s.origin === 'extra'));
    assert.equal(divergence(resolved).identical, false);
  });
});
