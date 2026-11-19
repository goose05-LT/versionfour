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

export const DEFAULT_SCHEDULE = Object.freeze({
  enabled: true,
  // 2am local, which is when nobody is watching, which is the whole reason
  // the other three rules exist.
  hour: 2,
  timezone: 'Australia/Perth',
});

export function normaliseSchedule(schedule) {
  const source = schedule ?? {};
  const hour = Number.parseInt(source.hour, 10);
  return {
    enabled: source.enabled !== false,
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_SCHEDULE.hour,
    timezone: typeof source.timezone === 'string' && source.timezone.trim() !== ''
      ? source.timezone.trim()
      : DEFAULT_SCHEDULE.timezone,
  };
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
export function describeNext(now, schedule = DEFAULT_SCHEDULE, lastRun = null) {
  const rules = normaliseSchedule(schedule);
  if (!rules.enabled) return 'The schedule is off. Imports only happen when somebody presses Apply.';

  const local = localParts(now, rules.timezone);
  const at = `${String(rules.hour).padStart(2, '0')}:00`;
  const ranToday = lastRun && lastRun.runDate === local.date;

  if (ranToday) return `Ran today. Next run tomorrow at ${at} ${rules.timezone}.`;
  if (local.hour < rules.hour) return `Due today at ${at} ${rules.timezone}.`;
  return `Due now: the ${at} window has passed and today has not run yet.`;
}
