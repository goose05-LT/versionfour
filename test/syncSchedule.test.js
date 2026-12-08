import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_SCHEDULE,
  WEEKLY_SCHEDULE,
  describeDays,
  describeNext,
  isStale,
  localParts,
  normaliseSchedule,
  runDateFor,
  shouldAttempt,
} from '../src/domain/syncSchedule.js';

// Perth is UTC+8 and does not observe daylight saving, so these are stable.
const at = (iso) => new Date(iso).getTime();

describe('normaliseSchedule', () => {
  it('defaults to on at 2am Perth', () => {
    assert.equal(DEFAULT_SCHEDULE.enabled, true);
    assert.equal(DEFAULT_SCHEDULE.hour, 2);
    assert.equal(DEFAULT_SCHEDULE.timezone, 'Australia/Perth');
  });

  it('survives rubbish', () => {
    assert.equal(normaliseSchedule({ hour: 99 }).hour, 2);
    assert.equal(normaliseSchedule({ hour: 'x' }).hour, 2);
    assert.equal(normaliseSchedule({ hour: -1 }).hour, 2);
    assert.equal(normaliseSchedule({ timezone: '  ' }).timezone, 'Australia/Perth');
    assert.equal(normaliseSchedule(null).hour, 2);
  });

  it('keeps a legitimate midnight, which is falsy and easy to lose', () => {
    assert.equal(normaliseSchedule({ hour: 0 }).hour, 0);
  });
});

describe('localParts', () => {
  it('reads the wall clock in the scheduled timezone, not UTC', () => {
    // 18:30 UTC is 02:30 the next day in Perth.
    const parts = localParts(at('2026-11-19T18:30:00Z'), 'Australia/Perth');
    assert.equal(parts.date, '2026-11-20');
    assert.equal(parts.hour, 2);
    assert.equal(parts.minute, 30);
  });

  it('reports midnight as hour 0, not 24', () => {
    assert.equal(localParts(at('2026-11-19T16:00:00Z'), 'Australia/Perth').hour, 0);
  });

  it('handles a timezone that does observe daylight saving', () => {
    // Sydney is UTC+11 in November.
    const parts = localParts(at('2026-11-19T18:30:00Z'), 'Australia/Sydney');
    assert.equal(parts.date, '2026-11-20');
    assert.equal(parts.hour, 5);
  });
});

describe('shouldAttempt', () => {
  const schedule = { enabled: true, hour: 2, timezone: 'Australia/Perth' };

  it('does not attempt before the hour', () => {
    // 01:30 Perth.
    const result = shouldAttempt(at('2026-11-19T17:30:00Z'), schedule);
    assert.equal(result.attempt, false);
    assert.match(result.reason, /01:30/);
  });

  it('attempts at the hour', () => {
    const result = shouldAttempt(at('2026-11-19T18:00:00Z'), schedule);
    assert.equal(result.attempt, true);
    assert.match(result.reason, /at the scheduled hour/);
  });

  // The rule the doc is most insistent about.
  it('still attempts hours later, because late beats skipping the day', () => {
    // 09:00 Perth, seven hours after the window.
    const result = shouldAttempt(at('2026-11-20T01:00:00Z'), schedule);
    assert.equal(result.attempt, true);
    assert.match(result.reason, /running late/);
  });

  it('attempts right up to the end of the day', () => {
    // 23:59 Perth.
    assert.equal(shouldAttempt(at('2026-11-20T15:59:00Z'), schedule).attempt, true);
  });

  it('does not attempt when switched off', () => {
    const result = shouldAttempt(at('2026-11-19T18:00:00Z'), { ...schedule, enabled: false });
    assert.equal(result.attempt, false);
    assert.match(result.reason, /switched off/);
  });

  it('carries the run date the claim will be made against', () => {
    assert.equal(shouldAttempt(at('2026-11-19T18:00:00Z'), schedule).runDate, '2026-11-20');
  });

  it('gives a run date that only changes at local midnight', () => {
    // 23:00 Perth on the 20th and 01:00 on the 21st are different days.
    assert.equal(runDateFor(at('2026-11-20T15:00:00Z'), schedule), '2026-11-20');
    assert.equal(runDateFor(at('2026-11-20T17:00:00Z'), schedule), '2026-11-21');
  });
});

describe('isStale', () => {
  const now = at('2026-11-20T06:00:00Z');

  it('leaves a fresh running row alone', () => {
    const run = { outcome: 'running', startedAt: new Date(now - 60_000).toISOString() };
    assert.equal(isStale(run, { now }), false);
  });

  it('calls a long running row what it is', () => {
    // A process that died partway leaves this behind, and if nothing ever
    // reclaims it the day can never be claimed again.
    const run = { outcome: 'running', startedAt: new Date(now - 3 * 60 * 60 * 1000).toISOString() };
    assert.equal(isStale(run, { now }), true);
  });

  it('ignores a run that already finished', () => {
    const run = { outcome: 'ok', startedAt: new Date(now - 99 * 60 * 60 * 1000).toISOString() };
    assert.equal(isStale(run, { now }), false);
    assert.equal(isStale(null, { now }), false);
  });
});

describe('describeNext', () => {
  const schedule = { enabled: true, hour: 2, timezone: 'Australia/Perth' };

  it('says when the schedule is off', () => {
    assert.match(describeNext(Date.now(), { ...schedule, enabled: false }), /schedule is off/);
  });

  it('says due today before the hour', () => {
    assert.match(describeNext(at('2026-11-19T17:00:00Z'), schedule), /Due today at 02:00/);
  });

  it('says due now when the window has passed and nothing ran', () => {
    assert.match(describeNext(at('2026-11-20T01:00:00Z'), schedule), /Due now/);
  });

  it('says tomorrow once today has run', () => {
    const lastRun = { runDate: '2026-11-20' };
    assert.match(describeNext(at('2026-11-20T01:00:00Z'), schedule, lastRun), /tomorrow/);
  });
});

// --- weekly ------------------------------------------------------------------
//
// Glyn, 08/12/2026, on the registrar: "Should it not cache and be on a sync
// schedule every week for example?"
//
// Two of these guard the direction this fails in. An import that has run
// nightly since migration 006 must not start skipping days because a `days`
// field arrived, and a weekly run asked for Monday has to mean Monday where
// the person is rather than Monday in UTC.

describe('which days a schedule runs on', () => {
  it('defaults to every day, so nothing that already runs nightly changes', () => {
    assert.deepEqual(normaliseSchedule({}).days, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(normaliseSchedule({ hour: 3 }).days, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(DEFAULT_SCHEDULE.days, [0, 1, 2, 3, 4, 5, 6]);
  });

  it('weekly means Mondays', () => {
    assert.deepEqual(WEEKLY_SCHEDULE.days, [1]);
    assert.equal(describeDays(WEEKLY_SCHEDULE), 'every Monday');
    assert.equal(describeDays(DEFAULT_SCHEDULE), 'every day');
  });

  it('survives rubbish, and an empty list is not a schedule that never runs', () => {
    // An empty list would be a schedule that can never fire, which is a
    // confusing way of writing "off". The off switch says that already.
    assert.deepEqual(normaliseSchedule({ days: [] }).days, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(normaliseSchedule({ days: 'monday' }).days, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(normaliseSchedule({ days: [1, 1, 9, -2, '3'] }).days, [1, 3]);
  });

  it('runs on its day and not on the others', () => {
    // 2026-12-07 is a Monday, 2026-12-08 a Tuesday.
    const monday = shouldAttempt(at('2026-12-07T02:30:00+08:00'), WEEKLY_SCHEDULE);
    assert.equal(monday.attempt, true);
    assert.equal(monday.runDate, '2026-12-07');

    const tuesday = shouldAttempt(at('2026-12-08T02:30:00+08:00'), WEEKLY_SCHEDULE);
    assert.equal(tuesday.attempt, false);
    assert.match(tuesday.reason, /Tuesday/);
    assert.match(tuesday.reason, /every Monday/);
  });

  it('the day is the local day, not the day it is in UTC', () => {
    // 09:00 Monday in Perth is 01:00 Monday UTC, but 03:00 Monday in Perth
    // is 19:00 SUNDAY in UTC. Reading the weekday off the instant would
    // skip the run every week and look like the scheduler being down.
    const earlyMonday = at('2026-12-07T03:00:00+08:00');
    assert.equal(new Date(earlyMonday).getUTCDay(), 0);
    assert.equal(localParts(earlyMonday, 'Australia/Perth').weekday, 1);
    assert.equal(shouldAttempt(earlyMonday, WEEKLY_SCHEDULE).attempt, true);
  });

  it('a missed Monday still runs late on Monday, and not on Tuesday', () => {
    const lateMonday = shouldAttempt(at('2026-12-07T16:00:00+08:00'), WEEKLY_SCHEDULE);
    assert.equal(lateMonday.attempt, true);
    assert.match(lateMonday.reason, /running late/);
  });

  it('says when the next one is rather than "due now" on a day it never runs', () => {
    const tuesday = describeNext(at('2026-12-08T09:00:00+08:00'), WEEKLY_SCHEDULE);
    assert.match(tuesday, /every Monday/);
    assert.doesNotMatch(tuesday, /Due now/);
  });
});
