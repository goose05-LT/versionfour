// How old a cached vendor answer is, and whether that is a problem.
//
// Caching a read is the easy half. The hard half is that a cached screen
// looks exactly like a live one, and three of these exist because of the
// ways that goes wrong quietly: never read drawn as an empty vendor, a
// failed read drawn as a successful one, and a week-old answer on a
// weekly schedule drawn as though it were late.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DAY_MS,
  describeAge,
  describeSnapshot,
  intervalOf,
} from '../src/domain/snapshotAge.js';
import { DEFAULT_SCHEDULE, WEEKLY_SCHEDULE } from '../src/domain/syncSchedule.js';

const NOW = new Date('2026-12-08T06:00:00Z');
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const WEEK = intervalOf(WEEKLY_SCHEDULE);

// --- never asked is not an empty answer --------------------------------------

test('never read is its own state, not a vendor with nothing in it', () => {
  // Absent is not empty, in the one place it does real harm. "We have not
  // asked Synergy" and "Synergy hold no domains" are opposite facts.
  const d = describeSnapshot(null, { everyMs: WEEK });
  assert.equal(d.state, 'never');
  assert.equal(d.severity, 'warn');
  assert.equal(d.age, null);
  assert.match(d.detail, /Nobody has asked/);
});

test('a row with no fetched-at is still never read', () => {
  assert.equal(describeSnapshot({ ok: true, payload: {} }, { everyMs: WEEK }).state, 'never');
});

// --- a failed read is said out loud ------------------------------------------

test('a failed last read outranks a perfectly recent answer', () => {
  // The data may be an hour old and still be the last thing we got before
  // the credential stopped working. That is the fact to lead with, or a
  // broken integration reads as a working one for a month.
  const d = describeSnapshot(
    { fetchedAt: ago(HOURS(1)), ok: false, error: { message: '401' } },
    { now: NOW, everyMs: WEEK },
  );
  assert.equal(d.severity, 'bad');
  assert.equal(d.lastAttemptFailed, true);
  assert.match(d.label, /Last read failed/);
  assert.match(d.label, /1 hour ago/);
  assert.deepEqual(d.error, { message: '401' });
});

function HOURS(n) { return n * 3600 * 1000; }

// --- staleness is measured against the schedule, not a fixed number ----------

test('a week old on a weekly schedule is not stale', () => {
  // The number that matters is the one somebody set. A weekly read is
  // not late at six days, and flagging it would train people to ignore
  // the flag.
  const d = describeSnapshot({ fetchedAt: ago(6 * DAY_MS), ok: true }, { now: NOW, everyMs: WEEK });
  assert.equal(d.state, 'fresh');
  assert.equal(d.severity, null);
});

test('a week old on a nightly schedule is abandoned', () => {
  const nightly = intervalOf(DEFAULT_SCHEDULE);
  const d = describeSnapshot({ fetchedAt: ago(7 * DAY_MS), ok: true }, { now: NOW, everyMs: nightly });
  assert.equal(d.state, 'abandoned');
  assert.equal(d.severity, 'bad');
  assert.match(d.detail, /probably not running/);
});

test('between the two intervals is stale rather than abandoned', () => {
  const d = describeSnapshot({ fetchedAt: ago(16 * DAY_MS), ok: true }, { now: NOW, everyMs: WEEK });
  assert.equal(d.state, 'stale');
  assert.equal(d.severity, 'warn');
});

test('the interval comes from how many days a week it runs', () => {
  assert.equal(intervalOf(DEFAULT_SCHEDULE), DAY_MS);
  assert.equal(intervalOf(WEEKLY_SCHEDULE), 7 * DAY_MS);
  assert.equal(intervalOf({ days: [1, 4] }), Math.round(3.5 * DAY_MS));
  // An absent days list means every day here, because that is what
  // normaliseSchedule makes of it. Two functions disagreeing about what
  // absent means is how a cache quietly starts flagging everything, or
  // nothing, as late.
  assert.equal(intervalOf(null), DAY_MS);
});

// --- words ------------------------------------------------------------------

test('an age reads the way a person would say it', () => {
  assert.equal(describeAge(0), 'just now');
  assert.equal(describeAge(30 * 1000), 'just now');
  assert.equal(describeAge(60 * 1000), '1 minute ago');
  assert.equal(describeAge(HOURS(1)), '1 hour ago');
  assert.equal(describeAge(HOURS(25)), '1 day ago');
  assert.equal(describeAge(9 * DAY_MS), '9 days ago');
  assert.equal(describeAge(null), null);
});

test('a clock that disagrees does not produce "in -3 minutes"', () => {
  // App Service and Postgres can be a second or two apart, and a snapshot
  // written just now can read as being from the future.
  assert.equal(describeAge(-5000), 'just now');
});
