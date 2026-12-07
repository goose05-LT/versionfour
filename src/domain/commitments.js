// Whether a commitment is in date, and how we know.
//
// Pure. No database, no network, no clock of its own: every function that
// cares about today takes it as an argument, because a rule that reads the
// clock is a rule you cannot test at a boundary.
//
// The vocabulary is done, when, and how we know. There is no score, no
// percentage and no rating anywhere in this file, and that is deliberate.
// The operations guide's own language rules prohibit "compliance
// readiness" and "security posture", and a single number over mixed
// evidence is both of those wearing a different hat.

import { CADENCES, timesPerYear } from './cadences.js';

// How late is late, when nobody has said.
//
// Roughly a tenth of the period, rounded to something a person would
// actually say out loud. A quarterly review held four weeks into the next
// quarter is late but not yet a finding; one held three months late is.
const DEFAULT_GRACE = Object.freeze({
  monthly: 7,
  quarterly: 21,
  six_monthly: 30,
  yearly: 60,
});

export function defaultGrace(cadence) {
  return DEFAULT_GRACE[cadence] ?? null;
}

export function graceFor(cadence, graceDays) {
  return Number.isInteger(graceDays) ? graceDays : defaultGrace(cadence);
}

// --- periods ----------------------------------------------------------------

// Dates in and out are ISO day strings. Never Date objects across the
// boundary: a Date carries a timezone nobody asked for, and a commitment
// owed in a quarter is owed on days, not instants.

function parseDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

function day(y, m, d) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function lastDayOf(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function addDays(dayStr, n) {
  const at = parseDay(dayStr);
  if (!at) return null;
  const t = Date.UTC(at.y, at.m - 1, at.d) + n * 86400000;
  const d = new Date(t);
  return day(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function daysBetween(from, to) {
  const a = parseDay(from);
  const b = parseDay(to);
  if (!a || !b) return null;
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}

// The period a date falls in, on a calendar year.
//
// Calendar rather than counted from when the client signed, because every
// client's quarterly review should land in the same quarter as every other
// client's. A per-client anniversary makes the cross-client "what is due"
// list unreadable, which is the list worth having.
export function periodOf(cadence, onDay) {
  const at = parseDay(onDay);
  if (!at) return null;
  const per = timesPerYear(cadence);
  if (!per) return null;

  const monthsEach = 12 / per;
  const index = Math.floor((at.m - 1) / monthsEach);
  const startMonth = index * monthsEach + 1;
  const endMonth = startMonth + monthsEach - 1;
  return {
    start: day(at.y, startMonth, 1),
    end: day(at.y, endMonth, lastDayOf(at.y, endMonth)),
  };
}

export function previousPeriod(cadence, period) {
  if (!period) return null;
  const before = addDays(period.start, -1);
  return before ? periodOf(cadence, before) : null;
}

// Every period that has already closed this year and last, most recent
// first. Enough history for a datasheet and for the one question it has to
// answer honestly: how far back does "nothing recorded" go.
export function closedPeriods(cadence, onDay, howMany = 4) {
  let period = periodOf(cadence, onDay);
  if (!period) return [];
  const out = [];
  // The current period is not closed yet, so it is not overdue yet either.
  period = previousPeriod(cadence, period);
  while (period && out.length < howMany) {
    out.push(period);
    period = previousPeriod(cadence, period);
  }
  return out;
}

// --- is it in date ----------------------------------------------------------

// Four states, and the fourth is the honest one.
//
//   done      an event covers the current or the last closed period
//   due       the current period is open and nothing is recorded yet
//   overdue   the last closed period has no event, and the grace has run out
//   unknown   nothing has ever been recorded against this commitment
//
// 'unknown' and 'overdue' are deliberately different. "We have never
// recorded this" and "we missed the last one" are different conversations,
// and collapsing them into a red mark loses the one that matters on day
// one, when every row is the first.
export function stateOf({ cadence, graceDays = null, events = [] }, today) {
  const current = periodOf(cadence, today);
  if (!current) return { state: 'unknown', reason: 'no period' };

  const live = events.filter((e) => e && !e.deletedAt);
  if (!live.length) return { state: 'unknown', period: current, last: null };

  const byPeriod = new Map(live.map((e) => [e.periodStart, e]));
  const hit = byPeriod.get(current.start);
  if (hit) return { state: 'done', period: current, last: hit };

  const last = previousPeriod(cadence, current);
  const lastHit = last ? byPeriod.get(last.start) : null;
  if (lastHit) {
    // The last closed period is covered and the current one is still open.
    return { state: 'done', period: current, last: lastHit, covers: 'previous' };
  }

  const grace = graceFor(cadence, graceDays);
  const over = last && grace !== null
    ? (daysBetween(last.end, today) ?? 0) > grace
    : false;
  const newest = live
    .slice()
    .sort((a, b) => String(b.periodStart).localeCompare(String(a.periodStart)))[0];

  return {
    state: over ? 'overdue' : 'due',
    period: current,
    missed: last ?? null,
    last: newest,
    graceDays: grace,
  };
}

// --- counting, without ever adding the grades together ----------------------

// Four counts, kept apart. Never a total, never a percentage. A caller
// that wants "92%" has to write the division itself, and should not.
export function tally(rows) {
  const out = { measured: 0, evidenced: 0, asserted: 0, nothingRecorded: 0 };
  for (const row of rows ?? []) {
    const grade = row?.state === 'done' || row?.state === 'due'
      ? row?.last?.grade
      : null;
    if (grade === 'measured') out.measured += 1;
    else if (grade === 'evidenced') out.evidenced += 1;
    else if (grade === 'asserted') out.asserted += 1;
    else out.nothingRecorded += 1;
  }
  return out;
}

// How the four states count, which is a different question from how we
// know. Kept separate for the same reason.
export function states(rows) {
  const out = { done: 0, due: 0, overdue: 0, unknown: 0 };
  for (const row of rows ?? []) {
    if (out[row?.state] !== undefined) out[row.state] += 1;
  }
  return out;
}

// --- words for a person -----------------------------------------------------

const STATE_WORD = Object.freeze({
  done: 'in date',
  due: 'due this period',
  overdue: 'overdue',
  unknown: 'nothing recorded',
});

const GRADE_WORD = Object.freeze({
  measured: 'measured',
  evidenced: 'evidenced',
  asserted: 'asserted',
});

export function stateWord(state) {
  return STATE_WORD[state] ?? state;
}

export function gradeWord(grade) {
  if (!grade) return 'nothing recorded';
  return GRADE_WORD[grade] ?? grade;
}

// What the grade actually means, for the title attribute. Spelled out
// because "asserted" beside a tick looks like a pass unless somebody says
// what it is.
export const GRADE_MEANING = Object.freeze({
  measured: 'A connector read this from the system that knows.',
  evidenced: 'A person did it and left a ticket, document or link.',
  asserted: 'Somebody said it happened. There is nothing attached.',
});

// Rows in the order a person wants them: the problems first, then what is
// coming, then what is fine. Within a state, by name.
const STATE_ORDER = ['overdue', 'unknown', 'due', 'done'];

export function worstFirst(rows) {
  return (rows ?? []).slice().sort((a, b) => {
    const byState = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
    if (byState !== 0) return byState;
    return String(a.name ?? '').localeCompare(String(b.name ?? ''));
  });
}

// Everything a client's plan commits us to, from the matrix rows they
// hold. A cell is a commitment when it is included and somebody has said
// how often. Anything else is a promise without a period, which cannot be
// in date or out of it, and so has no row here.
export function commitmentsFrom(cells) {
  return (cells ?? []).filter((c) => c && c.included === 'yes' && c.cadence);
}

export const CADENCE_KEYS_IN_ORDER = Object.freeze(CADENCES.map((c) => c.key));
