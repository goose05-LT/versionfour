// When a scheduled sync should run. Pure: given a clock reading and what
// has already run, decide. No database, no timers.
//
// The rules come from docs/BUILD_PHASES.md and are not negotiable:
//
//   - the database enforces once per day, not this file. Everything here
//     does is decide whether to TRY. The claim that actually prevents two
//     runs is a unique index, because App Service overlaps instances during
//     a deploy and "there is only one worker" is false at exactly the
//     moment it matters
//   - a missed window runs late rather than skipping the day
//   - every run writes a row, including the failures
//   - the off switch defaults to on in production

// Which weekdays a run is allowed on. 0 is Sunday, the way Date does it.
// Every day is the default and stays the default: an import that has run
// nightly since migration 006 must not start skipping days because this
// field arrived.
export const EVERY_DAY = Object.freeze([0, 1, 2, 3, 4, 5, 6]);

export const WEEKDAY_NAMES = Object.freeze([
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
]);

export const DEFAULT_SCHEDULE = Object.freeze({
  enabled: true,
  // 2am local, which is when nobody is watching, which is the whole reason
  // the other three rules exist.
  hour: 2,
  days: EVERY_DAY,
  timezone: 'Australia/Perth',
});

// Weekly rather than nightly, for the reads where nightly is just noise.
//
// Glyn, 08/12/2026, on the registrar: "Should it not cache and be on a
// sync schedule every week for example?" A domain expiry moves on the
// scale of months and auto renew changes when somebody changes it, so
// asking every night is 364 reads a year to learn nothing.
export const WEEKLY_SCHEDULE = Object.freeze({
  ...DEFAULT_SCHEDULE,
  days: Object.freeze([1]),
});

function cleanDays(value) {
  if (!Array.isArray(value)) return null;
  const days = [...new Set(
    value.map((d) => Number.parseInt(d, 10)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
  )].sort((a, b) => a - b);
  // An empty list is a schedule that can never run, which is a confusing
  // way of writing "off". The off switch says that already, so this
  // reads an empty list as nobody having chosen and falls back.
  return days.length > 0 ? days : null;
}

export function normaliseSchedule(schedule) {
  const source = schedule ?? {};
  const hour = Number.parseInt(source.hour, 10);
  return {
    enabled: source.enabled !== false,
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_SCHEDULE.hour,
    days: cleanDays(source.days) ?? [...EVERY_DAY],
    timezone: typeof source.timezone === 'string' && source.timezone.trim() !== ''
      ? source.timezone.trim()
      : DEFAULT_SCHEDULE.timezone,
  };
}

// Which days a schedule runs on, in words, for a screen to say out loud.
export function describeDays(schedule = DEFAULT_SCHEDULE) {
  const { days } = normaliseSchedule(schedule);
  if (days.length === 7) return 'every day';
  if (days.length === 1) return `every ${WEEKDAY_NAMES[days[0]]}`;
  return days.map((d) => WEEKDAY_NAMES[d]).join(', ');
}

// The local wall clock in the scheduled timezone. Done through Intl rather
// than by adding offsets, so daylight saving is the platform's problem and
// not a bug waiting for October.
export function localParts(now, timezone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(now)).map((p) => [p.type, p.value]),
  );
  // en-CA gives 24 as midnight in some runtimes.
  const hour = Number.parseInt(parts.hour, 10) % 24;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute: Number.parseInt(parts.minute, 10),
    // The weekday of the LOCAL date, not of the instant. At 9am Perth on a
    // Monday it is still Sunday in UTC, and a weekly run asked for Monday
    // means Monday where the person is.
    weekday: new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`).getUTCDay(),
  };
}

// The date a run belongs to, in the scheduled timezone. The claim is made
// against this, which is what makes a late run possible: at 9am the date is
// still today, so a window missed at 2am is still claimable.
export function runDateFor(now, schedule = DEFAULT_SCHEDULE) {
  const rules = normaliseSchedule(schedule);
  return localParts(now, rules.timezone).date;
}

// Should this process try to claim today's run?
//
// Deliberately permissive: it says yes for the whole rest of the day once
// the hour has passed. Being strict here would mean a process that was down
// at 2am skips the day entirely, and the doc is explicit that a missed
// window runs late instead.
export function shouldAttempt(now, schedule = DEFAULT_SCHEDULE) {
  const rules = normaliseSchedule(schedule);
  if (!rules.enabled) return { attempt: false, reason: 'the schedule is switched off' };

  const local = localParts(now, rules.timezone);

  // Checked before the hour, because "it is Tuesday and this runs on
  // Mondays" is the useful sentence and "it is 09:14 and the run is at
  // 02:00" is not, on a day it was never going to run.
  if (!rules.days.includes(local.weekday)) {
    return {
      attempt: false,
      reason: `it is ${WEEKDAY_NAMES[local.weekday]} and this runs ${describeDays(rules)}`,
      runDate: local.date,
    };
  }

  if (local.hour < rules.hour) {
    return {
      attempt: false,
      reason: `it is ${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')} and the run is at ${String(rules.hour).padStart(2, '0')}:00`,
      runDate: local.date,
    };
  }

  return {
    attempt: true,
    reason: local.hour > rules.hour ? 'running late, which beats skipping the day' : 'at the scheduled hour',
    runDate: local.date,
  };
}

// A run row left sitting in "running" is a process that died partway. It is
// not evidence that a sync is in progress forever, and after a while it has
// to be called what it is, or the day can never be claimed again.
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

export function isStale(run, { now = Date.now(), staleAfterMs = STALE_AFTER_MS } = {}) {
  if (!run || run.outcome !== 'running') return false;
  return new Date(run.startedAt).getTime() + staleAfterMs < now;
}

// What a person reads on the screen: when the next one is due.
// The next day in the list after today, wrapping round the week.
function nextDayName(weekday, days) {
  for (let step = 1; step <= 7; step += 1) {
    const day = (weekday + step) % 7;
    if (days.includes(day)) return step === 1 ? 'tomorrow' : WEEKDAY_NAMES[day];
  }
  return 'never';
}

export function describeNext(now, schedule = DEFAULT_SCHEDULE, lastRun = null) {
  const rules = normaliseSchedule(schedule);
  if (!rules.enabled) return 'The schedule is off. Imports only happen when somebody presses Apply.';

  const local = localParts(now, rules.timezone);
  const at = `${String(rules.hour).padStart(2, '0')}:00`;
  const ranToday = lastRun && lastRun.runDate === local.date;

  // A day this never runs on says so, rather than "due now" on a Tuesday
  // for a job that only ever runs on Mondays.
  if (!rules.days.includes(local.weekday)) {
    const next = nextDayName(local.weekday, rules.days);
    return `Runs ${describeDays(rules)}. Next run ${next} at ${at} ${rules.timezone}.`;
  }

  if (ranToday) {
    const next = rules.days.length === 7
      ? 'tomorrow'
      : nextDayName(local.weekday, rules.days);
    return `Ran today. Next run ${next} at ${at} ${rules.timezone}.`;
  }
  if (local.hour < rules.hour) return `Due today at ${at} ${rules.timezone}.`;
  return `Due now: the ${at} window has passed and today has not run yet.`;
}
