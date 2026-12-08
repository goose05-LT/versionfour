// How old a cached vendor answer is, and whether that is a problem.
//
// Caching a read is the easy half. The hard half is that a cached screen
// looks exactly like a live one, and VersionFour's whole claim is that a
// page nobody can check is still true at 2am. So:
//
//   not synced is not up to date. Every screen built on a snapshot says
//   when the vendor was asked, in words, where the person is looking
//
//   a read that failed is said out loud. Keeping yesterday's good answer
//   is right; drawing it as though we asked this morning is not
//
//   absent is not empty. Never read and read-and-got-nothing are
//   different facts and get different sentences
//
// Pure: no database, no clock of its own unless you let it default.

// When an answer stops being one you would rely on without checking.
// Two intervals rather than one, because "a bit older than planned" and
// "nobody has successfully read this in a month" are different problems
// and the second one is usually a broken credential rather than a slow
// schedule.
const STALE_MULTIPLE = 2;
const ABANDONED_MULTIPLE = 4;

export const HOUR_MS = 3600 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export function ageMs(iso, now = new Date()) {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  return now.getTime() - then;
}

// Plain words for a span. Not a library: the whole vocabulary a screen
// needs here is minutes, hours and days, and anything older than that is
// a number of days somebody should act on rather than "3 months ago".
export function describeAge(ms) {
  if (ms === null || ms === undefined) return null;
  if (ms < 0) return 'just now';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

// What to say about a snapshot, and how loudly.
//
// `everyMs` is how often the schedule means to refresh it. Staleness is
// measured against that rather than against a fixed number, because a
// weekly read is not stale at three days and a nightly one is.
export function describeSnapshot(snapshot, { now = new Date(), everyMs = 7 * DAY_MS } = {}) {
  // Nothing has ever been read. Not an error and not an empty vendor:
  // nobody has asked yet.
  if (!snapshot || !snapshot.fetchedAt) {
    return {
      state: 'never',
      severity: 'warn',
      age: null,
      ageMs: null,
      label: 'Never read',
      detail: 'Nobody has asked the vendor for this yet, so there is nothing to show.',
      lastAttemptFailed: Boolean(snapshot && snapshot.ok === false),
      error: snapshot?.error ?? null,
    };
  }

  const age = ageMs(snapshot.fetchedAt, now);
  const words = describeAge(age);
  const failed = snapshot.ok === false;

  const state = age >= everyMs * ABANDONED_MULTIPLE ? 'abandoned'
    : (age >= everyMs * STALE_MULTIPLE ? 'stale' : 'fresh');

  // A failed last attempt outranks the age. The data on screen may be
  // perfectly recent and still be the last thing we got before the
  // credential stopped working, and that is the fact worth leading with.
  if (failed) {
    return {
      state,
      severity: 'bad',
      age: words,
      ageMs: age,
      label: `Last read failed, showing the answer from ${words}`,
      detail: 'The vendor was asked again and would not answer, so this is the last answer we did get.',
      lastAttemptFailed: true,
      error: snapshot.error ?? null,
    };
  }

  if (state === 'abandoned') {
    return {
      state,
      severity: 'bad',
      age: words,
      ageMs: age,
      label: `Read ${words}`,
      detail: 'Long enough that the schedule is probably not running. Worth checking it is on.',
      lastAttemptFailed: false,
      error: null,
    };
  }

  if (state === 'stale') {
    return {
      state,
      severity: 'warn',
      age: words,
      ageMs: age,
      label: `Read ${words}`,
      detail: 'Older than the schedule means it to be.',
      lastAttemptFailed: false,
      error: null,
    };
  }

  return {
    state,
    severity: null,
    age: words,
    ageMs: age,
    label: `Read ${words}`,
    detail: null,
    lastAttemptFailed: false,
    error: null,
  };
}

// How often a schedule actually comes round, as a span, so staleness can
// be measured against the schedule somebody set rather than a guess.
export function intervalOf(schedule) {
  const days = Array.isArray(schedule?.days) ? schedule.days.length : 7;
  if (days <= 0) return 7 * DAY_MS;
  return Math.round((7 / days) * DAY_MS);
}
