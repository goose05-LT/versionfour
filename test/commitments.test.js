import test from 'node:test';
import assert from 'node:assert/strict';

import {
  closedPeriods, commitmentsFrom, daysBetween, defaultGrace, gradeWord,
  graceFor, periodOf, previousPeriod, stateOf, states, tally, worstFirst,
} from '../src/domain/commitments.js';

// --- periods ----------------------------------------------------------------

test('a quarter is the calendar quarter, whatever day you ask on', () => {
  assert.deepEqual(periodOf('quarterly', '2026-12-07'), { start: '2026-10-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('quarterly', '2026-10-01'), { start: '2026-10-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('quarterly', '2026-12-31'), { start: '2026-10-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('quarterly', '2026-01-01'), { start: '2026-01-01', end: '2026-03-31' });
});

test('the other three periods', () => {
  assert.deepEqual(periodOf('monthly', '2026-02-14'), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(periodOf('six_monthly', '2026-12-07'), { start: '2026-07-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('yearly', '2026-12-07'), { start: '2026-01-01', end: '2026-12-31' });
});

test('February knows about leap years', () => {
  assert.deepEqual(periodOf('monthly', '2028-02-10'), { start: '2028-02-01', end: '2028-02-29' });
});

test('a period nobody can work out is null, not a guess', () => {
  assert.equal(periodOf('fortnightly', '2026-12-07'), null);
  assert.equal(periodOf('quarterly', 'soon'), null);
  assert.equal(periodOf('quarterly', null), null);
});

test('the previous period steps across a year boundary', () => {
  const q1 = periodOf('quarterly', '2026-02-01');
  assert.deepEqual(previousPeriod('quarterly', q1), { start: '2025-10-01', end: '2025-12-31' });
});

test('closed periods never include the one still open', () => {
  const closed = closedPeriods('quarterly', '2026-12-07', 3);
  assert.deepEqual(closed.map((p) => p.start), ['2026-07-01', '2026-04-01', '2026-01-01']);
});

test('days between is signed and counts whole days', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-07'), 6);
  assert.equal(daysBetween('2026-12-07', '2026-12-01'), -6);
  assert.equal(daysBetween('2026-12-07', '2026-12-07'), 0);
  assert.equal(daysBetween('nonsense', '2026-12-07'), null);
});

// --- grace ------------------------------------------------------------------

test('grace defaults by period and is overridable with zero', () => {
  assert.equal(defaultGrace('quarterly'), 21);
  assert.equal(defaultGrace('yearly'), 60);
  assert.equal(defaultGrace('fortnightly'), null);
  assert.equal(graceFor('quarterly', 5), 5);
  assert.equal(graceFor('quarterly', 0), 0, 'zero grace is a real answer, not missing');
  assert.equal(graceFor('quarterly', null), 21);
});

// --- state ------------------------------------------------------------------

const held = (periodStart, grade = 'evidenced') => ({
  periodStart, grade, deletedAt: null,
});

test('nothing recorded is its own state, and is where every row starts', () => {
  const got = stateOf({ cadence: 'quarterly', events: [] }, '2026-12-07');
  assert.equal(got.state, 'unknown');
  assert.equal(got.last, null);
});

test('an event in the current period is in date', () => {
  const got = stateOf({ cadence: 'quarterly', events: [held('2026-10-01')] }, '2026-12-07');
  assert.equal(got.state, 'done');
});

test('the last closed period counts while this one is still open', () => {
  const got = stateOf({ cadence: 'quarterly', events: [held('2026-07-01')] }, '2026-10-05');
  assert.equal(got.state, 'done');
  assert.equal(got.covers, 'previous');
});

test('missing the last period is due until the grace runs out, then overdue', () => {
  // Q3 closed 30 September. Default quarterly grace is 21 days.
  const inGrace = stateOf({ cadence: 'quarterly', events: [held('2026-04-01')] }, '2026-10-15');
  assert.equal(inGrace.state, 'due');
  const after = stateOf({ cadence: 'quarterly', events: [held('2026-04-01')] }, '2026-10-30');
  assert.equal(after.state, 'overdue');
  assert.equal(after.missed.start, '2026-07-01');
});

test('zero grace makes it overdue the day the period closes', () => {
  const got = stateOf(
    { cadence: 'quarterly', graceDays: 0, events: [held('2026-04-01')] },
    '2026-10-02',
  );
  assert.equal(got.state, 'overdue');
});

test('a deleted event does not keep a commitment in date', () => {
  const gone = { periodStart: '2026-10-01', grade: 'asserted', deletedAt: '2026-12-01T00:00:00Z' };
  assert.equal(stateOf({ cadence: 'quarterly', events: [gone] }, '2026-12-07').state, 'unknown');
});

// --- counting ---------------------------------------------------------------

test('the grades are counted apart and never summed', () => {
  const rows = [
    { state: 'done', last: { grade: 'measured' } },
    { state: 'done', last: { grade: 'asserted' } },
    { state: 'done', last: { grade: 'asserted' } },
    { state: 'unknown', last: null },
    { state: 'overdue', last: { grade: 'evidenced' } },
  ];
  assert.deepEqual(tally(rows), {
    measured: 1, evidenced: 0, asserted: 2, nothingRecorded: 2,
  });
});

test('an overdue row counts as nothing recorded, whatever it once was', () => {
  const rows = [{ state: 'overdue', last: { grade: 'measured' } }];
  assert.equal(tally(rows).measured, 0);
  assert.equal(tally(rows).nothingRecorded, 1);
});

test('the states are counted separately from the grades', () => {
  const rows = [
    { state: 'done' }, { state: 'done' }, { state: 'overdue' }, { state: 'unknown' },
  ];
  assert.deepEqual(states(rows), { done: 2, due: 0, overdue: 1, unknown: 1 });
});

test('counting nothing gives four zeroes, not an empty object', () => {
  assert.deepEqual(tally([]), { measured: 0, evidenced: 0, asserted: 0, nothingRecorded: 0 });
  assert.deepEqual(tally(undefined), { measured: 0, evidenced: 0, asserted: 0, nothingRecorded: 0 });
});

// --- order and wording ------------------------------------------------------

test('the problems sort to the top, then by name', () => {
  const rows = [
    { state: 'done', name: 'Alpha' },
    { state: 'unknown', name: 'Zulu' },
    { state: 'overdue', name: 'Bravo' },
    { state: 'due', name: 'Charlie' },
    { state: 'unknown', name: 'Alpha' },
  ];
  assert.deepEqual(worstFirst(rows).map((r) => `${r.state} ${r.name}`), [
    'overdue Bravo', 'unknown Alpha', 'unknown Zulu', 'due Charlie', 'done Alpha',
  ]);
});

test('worstFirst does not mutate what it was given', () => {
  const rows = [{ state: 'done', name: 'A' }, { state: 'overdue', name: 'B' }];
  worstFirst(rows);
  assert.equal(rows[0].name, 'A');
});

test('no grade reads as nothing recorded, never as blank', () => {
  assert.equal(gradeWord(null), 'nothing recorded');
  assert.equal(gradeWord(undefined), 'nothing recorded');
  assert.equal(gradeWord('measured'), 'measured');
});

// --- what counts as a commitment --------------------------------------------

test('a commitment is an included cell with a period on it', () => {
  const cells = [
    { name: 'Security Review', included: 'yes', cadence: 'quarterly' },
    { name: 'Email Security', included: 'yes', cadence: null },
    { name: 'Print Management', included: 'addon', cadence: 'yearly' },
    { name: 'PAM', included: 'no', cadence: null },
    null,
  ];
  assert.deepEqual(commitmentsFrom(cells).map((c) => c.name), ['Security Review']);
});

test('an add-on with a period is not a commitment, because it was not sold', () => {
  const cells = [{ name: 'Print', included: 'addon', cadence: 'quarterly' }];
  assert.deepEqual(commitmentsFrom(cells), []);
});
