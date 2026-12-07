// Client documentation: what a document is made of, and what is missing.
//
// Pure. No database, no network, no markup.
//
// A document is a title, where it is filed, and a body of sections. Sections
// hold plain text, not HTML, for the same reason plan inclusions do: nothing
// stored needs sanitising, and a technician cannot put a script tag into the
// map of every client's infrastructure by pasting from a web page.
//
// The rule this module exists to enforce: a document that nobody has written
// anything in must never render as a document that says nothing applies. The
// empty state is an answer; a blank page pretending to be one is not.

import { describeSource, freshness } from './provenance.js';

// What shape of document this is. Three, and three on purpose.
//
// The ten kinds this started with were note, runbook, how-to,
// configuration, access, licensing, backup, contact, supplier and
// exception, which is two lists wearing one name. Half of them say what
// shape the document is and half say what it is about, so nothing filed
// properly: "backup" was a kind, a technology domain and a tag at the
// same time, and a person choosing between "runbook" and "how-to" was
// being asked a question with no answer.
//
// Shape is the kind. Subject is the technology domain and the tags.
//
// Glyn, 26/11/2026: "I like the idea of enforcing a naming convention.
// So if it is a how to the How to blah. If it is something else I dont
// actually know whould we append that naming convention."
//
// Two prefixes, enforced. The third is named for the thing rather than
// the task, because "Reference: Backup design" reads like a filing code
// and people fight filing codes.
export const KINDS = Object.freeze([
  Object.freeze({
    key: 'how-to',
    name: 'How to',
    prefix: 'How to ',
    hint: 'A task somebody performs. "How to restore a file from the backup".',
    // No Prerequisites heading and no Overview. Glyn, 02/12/2026:
    // "the fact i have the purpose bubble and the before you begin we
    // no longer need the pre req section or overview."
    //
    // Both were already on the page above the first heading. Purpose
    // is the one line saying what this is for, Before you start is the
    // list of what has to be true first, and an Overview section under
    // the two of them is where somebody writes the purpose again in a
    // paragraph. A document that says the same thing twice is a
    // document where the two copies eventually disagree.
    sections: Object.freeze(['Steps', 'Internal notes']),
  }),
  Object.freeze({
    key: 'troubleshooting',
    name: 'Troubleshooting',
    prefix: 'Troubleshooting ',
    hint: 'What to do when something is broken. "Troubleshooting Outlook disconnections".',
    sections: Object.freeze(['Symptoms', 'Checks', 'Fixes', 'Internal notes']),
  }),
  Object.freeze({
    key: 'reference',
    name: 'Reference',
    prefix: null,
    hint: 'What a thing is and how it is set up. Name the thing, not the task: "Backup design".',
    sections: Object.freeze(['Details', 'Internal notes']),
  }),
]);

export const KIND_KEYS = Object.freeze(KINDS.map((k) => k.key));

export function kindFor(key) {
  return KINDS.find((k) => k.key === key) ?? null;
}


// A new document starts with headings rather than a blank page, because
// a blank page is where documentation goes to not get written.
//
// There is no "Why" here. Glyn, 26/11/2026: "The why in documentation
// doesnt make sense, only in standards and process." He is right: a
// standard exists because of a reason and a process is a decision about
// how the business runs, but a runbook is a sequence, and a Why heading
// on one is a box people put the overview in twice.
export function startingBody(kind) {
  const entry = kindFor(kind) ?? KINDS[0];
  return bodyForStorage({
    sections: entry.sections.map((title) => ({ title, text: null })),
  });
}

// Whether a title obeys its kind, and what to do about it if not.
//
// Returns the corrected title rather than only a verdict, so the screen
// can type the prefix for somebody instead of telling them off for not
// having typed it.
export function titleForKind(kind, title) {
  const entry = kindFor(kind);
  let clean = cleanLine(title);
  if (!clean) return { ok: false, title: null, error: 'a document needs a title' };
  if (!entry) return { ok: true, title: clean, error: null };

  const starts = (value, prefix) => value.toLowerCase().startsWith(prefix.toLowerCase());

  if (entry.prefix) {
    // The prefix typed twice.
    //
    // The Add a document dialog types "How to " into the field for
    // you and leaves the caret at the end, which is right until
    // somebody pastes the whole title in, or types it out of habit.
    // Then the document is called "How to How to restore a mailbox"
    // and the server accepts it, because it does start with the
    // prefix. Collapsed here rather than in the dialog, so the rename
    // field and the API get the same answer.
    const twice = (entry.prefix + entry.prefix).toLowerCase();
    while (clean.toLowerCase().startsWith(twice)) {
      clean = clean.slice(entry.prefix.length);
    }
    if (starts(clean, entry.prefix)) {
      // "how to restore a file" becomes "How to restore a file". The
      // convention is the point; the shift key is not.
      return { ok: true, title: entry.prefix + clean.slice(entry.prefix.length), error: null };
    }
    return {
      ok: false,
      title: entry.prefix + clean,
      error: `a ${entry.name} document is called "${entry.prefix}something"`,
    };
  }

  // Reference: it must not be wearing another kind's prefix, because
  // then it is that kind and somebody has picked the wrong one.
  const worn = KINDS.find((k) => k.prefix && starts(clean, k.prefix));
  if (worn) {
    return {
      ok: false,
      title: clean,
      error: `"${worn.prefix.trim()}" is how a ${worn.name} document starts. A reference document is named for the thing: "Backup design", not "How to back up".`,
    };
  }
  return { ok: true, title: clean, error: null };
}

// Documents written before the convention existed. Not renamed: a title
// somebody chose is theirs, and a rename nobody asked for is how a
// search that used to work stops working. Listed instead.
export function inConvention(document) {
  if (!document) return false;
  const entry = kindFor(document.kind);
  if (!entry) return false;
  return titleForKind(document.kind, document.title).ok;
}

// Free text, lowercased, deduplicated, capped. What the document is
// about, alongside the technology domain.
const MAX_TAGS = 12;
const MAX_TAG = 32;

export function normaliseTags(tags) {
  const given = Array.isArray(tags)
    ? tags
    : String(tags ?? '').split(',');
  const out = [];
  for (const raw of given) {
    if (typeof raw !== 'string') continue;
    const tag = raw.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, MAX_TAG);
    if (!tag) continue;
    if (out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

// Where a document applies. 'client' is about this client. 'universal'
// is how we do a thing everywhere.
export const SCOPES = Object.freeze(['client', 'universal']);

export function normaliseScope(scope) {
  return SCOPES.includes(scope) ? scope : 'client';
}

export const STATUSES = ['draft', 'current', 'superseded'];

const MAX_SECTIONS = 40;
const MAX_PREREQUISITES = 20;
const MAX_SECTION_TEXT = 20000;
const MAX_TITLE = 200;

function cleanLine(value, limit = MAX_TITLE) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.slice(0, limit);
}

// Prose keeps its line breaks. Only the trailing whitespace goes, and runs
// of blank lines collapse to one, because a paste from Word otherwise
// arrives with six.
function cleanProse(value, limit = MAX_SECTION_TEXT) {
  if (typeof value !== 'string') return null;
  const trimmed = value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!trimmed) return null;
  return trimmed.slice(0, limit);
}

function keyFor(title, index) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || `section-${index + 1}`;
}

// Safe against a body that is null, a string, an array, or something a
// later version of this file wrote.
export function normaliseBody(body) {
  const raw = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const given = Array.isArray(raw.sections) ? raw.sections : [];

  const sections = [];
  const seen = new Set();

  for (const section of given) {
    if (!section || typeof section !== 'object') continue;
    if (sections.length >= MAX_SECTIONS) break;
    const title = cleanLine(section.title, 120) ?? `Section ${sections.length + 1}`;
    let key = cleanLine(section.key, 60) ?? keyFor(title, sections.length);
    while (seen.has(key)) key = `${key}-2`;
    seen.add(key);
    sections.push({ key, title, text: cleanProse(section.text) });
  }

  return {
    sections,
    prerequisites: normalisePrerequisites(raw.prerequisites),
    minutes: normaliseMinutes(raw.minutes),
  };
}

// Eight hours. Longer than that and it is a project, not a document.
export const MAX_MINUTES = 480;

// How long the job takes, in minutes, as somebody typed it.
//
// Not a read time and not derived from the word count. The "~ 5 min"
// next to a how-to means how long the work takes, which no amount of
// counting words can tell you. So it is typed or it is absent, and
// absent is drawn as absent rather than guessed at.
export function normaliseMinutes(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const whole = Math.round(n);
  if (whole < 1) return null;
  return Math.min(whole, MAX_MINUTES);
}

// Said the way a person would say it, because "90 minutes" is a number
// and "about an hour and a half" is an answer.
export function minutesInWords(minutes) {
  const n = normaliseMinutes(minutes);
  if (n === null) return null;
  if (n < 60) return `about ${n} min`;
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  if (!rest) return `about ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  if (rest === 30) return `about ${hours}.5 hours`;
  return `about ${hours}h ${rest}m`;
}

// What you need before you start. Glyn, 27/11/2026: "I think we need to
// combine the Overview and pre reqs. Maybe pre reqs are an add which
// adds it as a checkable item."
//
// So they stop being a section. A section is prose, and "Xero access"
// is not prose, it is an item: something you either have or do not, and
// the answer is different at every client. As a heading full of bullets
// it could not be counted, shown at the top, or checked off on a run.
// As a list it can.
function normalisePrerequisites(given) {
  if (!Array.isArray(given)) return [];
  const out = [];
  const seen = new Set();
  for (const item of given) {
    if (out.length >= MAX_PREREQUISITES) break;
    const text = cleanLine(typeof item === 'string' ? item : item?.text, 200);
    if (!text) continue;
    let key = cleanLine(typeof item === 'object' ? item?.key : null, 60)
      ?? keyFor(text, out.length);
    while (seen.has(key)) key = `${key}-2`;
    seen.add(key);
    out.push({ key, text });
  }
  return out;
}

export function bodyForStorage(body) {
  const { sections, prerequisites, minutes } = normaliseBody(body);
  // Empty sections are kept. Somebody who adds a heading and comes back
  // tomorrow to fill it in has to find it still there, and an empty heading
  // on the screen is a visible question rather than a silent absence.
  return {
    sections: sections.map((s) => ({ key: s.key, title: s.title, text: s.text })),
    prerequisites: prerequisites.map((p) => ({ key: p.key, text: p.text })),
    minutes,
  };
}

export function addPrerequisite(body, text) {
  const clean = cleanLine(text, 200);
  if (!clean) {
    const err = new Error('a prerequisite needs some words');
    err.status = 400;
    throw err;
  }
  const parts = normaliseBody(body);
  const { prerequisites } = parts;
  if (prerequisites.length >= MAX_PREREQUISITES) {
    const err = new Error('that is as many prerequisites as one document can hold');
    err.status = 400;
    throw err;
  }
  const key = keyFor(clean, prerequisites.length);
  if (prerequisites.some((p) => p.key === key)) {
    const err = new Error('that is already on the list');
    err.status = 409;
    throw err;
  }
  return bodyForStorage({ ...parts, prerequisites: [...prerequisites, { key, text: clean }] });
}

export function removePrerequisite(body, key) {
  const parts = normaliseBody(body);
  if (!parts.prerequisites.some((p) => p.key === key)) {
    const err = new Error('no such prerequisite');
    err.status = 404;
    throw err;
  }
  return bodyForStorage({
    ...parts,
    prerequisites: parts.prerequisites.filter((p) => p.key !== key),
  });
}

export function addSection(body, title) {
  const clean = cleanLine(title, 120);
  if (!clean) {
    const err = new Error('a section needs a heading');
    err.status = 400;
    throw err;
  }
  const parts = normaliseBody(body);
  const { sections } = parts;
  if (sections.length >= MAX_SECTIONS) {
    const err = new Error('that is as many sections as one document can hold');
    err.status = 400;
    throw err;
  }
  const key = keyFor(clean, sections.length);
  if (sections.some((s) => s.key === key)) {
    const err = new Error('there is already a section with that heading');
    err.status = 409;
    throw err;
  }
  return bodyForStorage({ ...parts, sections: [...sections, { key, title: clean, text: null }] });
}

export function removeSection(body, key) {
  const parts = normaliseBody(body);
  if (!parts.sections.some((s) => s.key === key)) {
    const err = new Error('no such section');
    err.status = 404;
    throw err;
  }
  return bodyForStorage({ ...parts, sections: parts.sections.filter((s) => s.key !== key) });
}

// How long the job takes. Its own mutator rather than a field on the
// document PATCH, so saving it goes through the same version check as
// writing a section and cannot quietly replace a body somebody else is
// halfway through editing.
export function setMinutes(body, minutes) {
  const parts = normaliseBody(body);
  return bodyForStorage({ ...parts, minutes: normaliseMinutes(minutes) });
}

export function setSection(body, key, { title, text } = {}) {
  const parts = normaliseBody(body);
  const { sections } = parts;
  if (!sections.some((s) => s.key === key)) {
    const err = new Error('no such section');
    err.status = 404;
    throw err;
  }
  return bodyForStorage({
    ...parts,
    sections: sections.map((section) => (section.key === key
      ? {
        ...section,
        title: title === undefined ? section.title : (cleanLine(title, 120) ?? section.title),
        text: text === undefined ? section.text : cleanProse(text),
      }
      : section)),
  });
}

function wordsIn(value) {
  if (!value) return 0;
  return value.split(/\s+/).filter(Boolean).length;
}

// Enough for a list to say whether a document is worth opening. A title with
// nothing under it is the row worth chasing, and it is invisible unless
// somebody counts.
export function describedness(body) {
  const { sections } = normaliseBody(body);
  const written = sections.filter((s) => Boolean(s.text));
  return {
    sections: sections.length,
    written: written.length,
    empty: sections.length - written.length,
    words: sections.reduce((n, s) => n + wordsIn(s.text), 0),
    explained: written.length > 0,
  };
}

// --- review ------------------------------------------------------------------
//
// Documentation nobody rereads goes wrong quietly, and the wrongness is
// discovered at 2am by somebody who has no way to check. A review date is
// the cheapest possible guard, so the only clever thing here is refusing to
// treat "no date set" as "fine".

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysBetween(a, b) {
  return Math.round((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000));
}

// How long a document is good for, and when it is next due.
//
// Glyn, 27/11/2026: "Review dates should be set to be 12 month on last
// review. Now, we should be able to set that in the backend or override
// at document level. I.e. review documents every 12 months or period
// set in admin under document management. Then at document level
// override."
//
// Two numbers, one of them usually absent. The tenant period is what
// Admin says; the document period is null unless somebody has decided
// this one is different. Null is not twelve: "nobody has thought about
// it" and "twelve months, deliberately" are different facts, and the
// screen says which.
export const DEFAULT_REVIEW_MONTHS = 12;
const MAX_REVIEW_MONTHS = 120;

export function normaliseReviewMonths(value) {
  if (value === null || value === undefined || value === '') return null;
  const months = Number(value);
  if (!Number.isInteger(months) || months < 1 || months > MAX_REVIEW_MONTHS) return null;
  return months;
}

export function reviewMonthsFor(document, tenantMonths) {
  return normaliseReviewMonths(document?.reviewMonths)
    ?? normaliseReviewMonths(tenantMonths)
    ?? DEFAULT_REVIEW_MONTHS;
}

// The date a review done today pushes the next one out to. Months, not
// days, because "every twelve months" is what people say and 365 days
// drifts a day a year against it.
export function reviewDueFrom(from, months) {
  const start = toDate(from) ?? new Date();
  const out = new Date(Date.UTC(
    start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate(),
  ));
  out.setUTCMonth(out.getUTCMonth() + (normaliseReviewMonths(months) ?? DEFAULT_REVIEW_MONTHS));
  return out.toISOString().slice(0, 10);
}

// --- reviewing, as an act rather than a date --------------------------------
//
// Three outcomes, because "not current" is two facts wearing one word. A
// document that is wrong and still needed wants rewriting; a document that
// should not be here wants retiring, and the reason it goes is worth
// keeping.

export const REVIEW_OUTCOMES = Object.freeze([
  {
    key: 'current',
    name: 'Still current',
    detail: 'Read it, and it is still right. The clock starts again.',
    noteRequired: false,
  },
  {
    key: 'rewrite',
    name: 'Needs a rewrite',
    detail: 'Read it, and it is wrong or out of date. It stays due until somebody fixes it.',
    noteRequired: true,
  },
  {
    key: 'retire',
    name: 'Retire it',
    detail: 'This should not be here any more. It is kept, marked superseded.',
    noteRequired: false,
  },
]);

export const REVIEW_OUTCOME_KEYS = Object.freeze(REVIEW_OUTCOMES.map((o) => o.key));

// Why a document is being retired. A short list we can count, with the note
// for everything the list does not say. Glyn's words: "obsolete. No longer
// our way etc."
export const RETIRE_REASONS = Object.freeze([
  { key: 'obsolete', name: 'Obsolete: the thing it describes is gone' },
  { key: 'not-our-way', name: 'We do not do it this way any more' },
  { key: 'replaced', name: 'Another document covers it now' },
  { key: 'never-applied', name: 'It never applied here' },
]);

export const RETIRE_REASON_KEYS = Object.freeze(RETIRE_REASONS.map((r) => r.key));

export function retireReasonName(key) {
  return RETIRE_REASONS.find((r) => r.key === key)?.name ?? null;
}

// What a review is allowed to be, and what it does. Pure, so the rule that
// a rewrite must not push the date out is testable without a database.
export function planReview(
  { outcome, reason = null, note = null } = {},
  { months = DEFAULT_REVIEW_MONTHS, now = new Date() } = {},
) {
  if (!REVIEW_OUTCOME_KEYS.includes(outcome)) {
    const err = new Error('say whether it is still current');
    err.status = 400;
    throw err;
  }

  const spec = REVIEW_OUTCOMES.find((o) => o.key === outcome);
  const cleanNote = cleanProse(note, 2000);
  if (spec.noteRequired && !cleanNote) {
    const err = new Error('say what is wrong with it');
    err.status = 400;
    throw err;
  }

  if (outcome === 'retire') {
    if (!RETIRE_REASON_KEYS.includes(reason)) {
      const err = new Error('say why it is being retired');
      err.status = 400;
      throw err;
    }
    return {
      review: { outcome, reason, note: cleanNote },
      // A retired document has no next review. Leaving a date on it would
      // put it back in somebody's overdue list for a job nobody should do.
      document: { reviewDue: null, status: 'superseded' },
    };
  }

  if (outcome === 'rewrite') {
    return {
      // The date deliberately does not move. Saying a document is wrong
      // must not be the thing that makes it look attended to.
      review: { outcome, reason: null, note: cleanNote },
      document: {},
    };
  }

  return {
    review: { outcome, reason: null, note: cleanNote },
    document: { reviewDue: reviewDueFrom(now, months) },
  };
}

// What the newest review means on screen. A document with no review at all
// is not a document that failed one, and the two must not read the same.
export function reviewVerdict(latest) {
  if (!latest) {
    return {
      state: 'never',
      label: 'Never reviewed',
      detail: 'Nobody has said whether this is still right.',
      tone: 'quiet',
    };
  }
  const who = latest.reviewedByName ?? 'somebody';
  const when = typeof latest.reviewedAt === 'string'
    ? latest.reviewedAt.slice(0, 10)
    : toDate(latest.reviewedAt)?.toISOString().slice(0, 10) ?? null;
  if (latest.outcome === 'rewrite') {
    return {
      state: 'rewrite',
      label: 'Needs a rewrite',
      detail: `${who} read it${when ? ` on ${when}` : ''} and said it is wrong or out of date.`,
      tone: 'warn',
    };
  }
  if (latest.outcome === 'retire') {
    return {
      state: 'retired',
      label: 'Retired',
      detail: `${who} retired it${when ? ` on ${when}` : ''}: ${retireReasonName(latest.reason) ?? 'no reason given'}.`,
      tone: 'quiet',
    };
  }
  return {
    state: 'current',
    label: 'Reviewed',
    detail: `${who} read it${when ? ` on ${when}` : ''} and said it is still right.`,
    tone: 'good',
  };
}

// A review is of a version. The document can move on afterwards, and when
// it has, the review is still true about what it read and no longer true
// about what is on screen.
export function reviewIsStale(latest, document) {
  if (!latest || latest.documentVersion === null || latest.documentVersion === undefined) return false;
  if (typeof document?.version !== 'number') return false;
  return document.version > latest.documentVersion;
}

export function reviewState(document, now = new Date()) {
  const due = toDate(document?.reviewDue);
  if (!due) {
    return {
      state: 'unset',
      days: null,
      label: 'No review date',
      // Not a failure, and not a pass either. Saying so is the point.
      detail: 'Nobody has said when this should be read again.',
    };
  }
  const days = daysBetween(due, now);
  if (days < 0) {
    const over = Math.abs(days);
    return {
      state: 'overdue',
      days,
      label: `Review overdue by ${over} day${over === 1 ? '' : 's'}`,
      detail: 'This was due to be checked and has not been.',
    };
  }
  if (days <= 30) {
    return {
      state: 'due-soon',
      days,
      label: days === 0 ? 'Review due today' : `Review due in ${days} day${days === 1 ? '' : 's'}`,
      detail: null,
    };
  }
  return { state: 'ok', days, label: `Review due in ${days} days`, detail: null };
}

// --- a document, summarised for a list ---------------------------------------

export function summarise(document, { systemName = null } = {}, now = new Date()) {
  const content = describedness(document?.body);
  const review = reviewState(document, now);
  const origin = describeSource(
    { source: document?.source, systemName, lastFetchedAt: document?.lastFetchedAt },
    now,
  );

  return {
    content,
    review,
    origin,
    // One flag a list can sort on. A document is worth somebody's attention
    // when it is empty, overdue, or came from a system that has gone quiet.
    needsAttention: !content.explained || review.state === 'overdue' || origin.stale,
  };
}

// --- versions -----------------------------------------------------------------
//
// The history is only useful if it says what changed. A list of twelve
// identical "edited" rows answers nothing.

const TRACKED = [
  ['title', 'Title'],
  ['kind', 'Kind'],
  ['summary', 'Summary'],
  ['status', 'Status'],
  ['domainId', 'Domain'],
  ['siteId', 'Site'],
];

export function changedFields(before, after) {
  const changes = [];

  for (const [field, label] of TRACKED) {
    if ((before?.[field] ?? null) !== (after?.[field] ?? null)) changes.push(label);
  }

  const was = normaliseBody(before?.body).sections;
  const now_ = normaliseBody(after?.body).sections;
  const wasByKey = new Map(was.map((s) => [s.key, s]));
  const nowByKey = new Map(now_.map((s) => [s.key, s]));

  for (const [key, section] of nowByKey) {
    const previous = wasByKey.get(key);
    if (!previous) changes.push(`Added ${section.title}`);
    else if (previous.text !== section.text) changes.push(`Edited ${section.title}`);
  }
  for (const [key, section] of wasByKey) {
    if (!nowByKey.has(key)) changes.push(`Removed ${section.title}`);
  }

  const wasNeeded = normaliseBody(before?.body).prerequisites;
  const nowNeeded = normaliseBody(after?.body).prerequisites;
  const neededKeys = new Set(wasNeeded.map((p) => p.key));
  for (const item of nowNeeded) {
    if (!neededKeys.has(item.key)) changes.push(`Needs ${item.text} first`);
  }
  const nowKeys = new Set(nowNeeded.map((p) => p.key));
  for (const item of wasNeeded) {
    if (!nowKeys.has(item.key)) changes.push(`No longer needs ${item.text} first`);
  }

  // Standing in for a universal document, said by name. The history is
  // where somebody goes to find out when this client stopped doing it
  // the usual way, and "Instead of, changed" does not answer that.
  const wasInstead = before?.insteadOfId ?? null;
  const nowInstead = after?.insteadOfId ?? null;
  if (wasInstead !== nowInstead) {
    changes.push(nowInstead === null
      ? `No longer instead of ${before?.insteadOfTitle ?? 'a universal document'}`
      : `Instead of ${after?.insteadOfTitle ?? 'a universal document'}`);
  }

  const wasMinutes = normaliseBody(before?.body).minutes;
  const nowMinutes = normaliseBody(after?.body).minutes;
  if (wasMinutes !== nowMinutes) {
    changes.push(nowMinutes === null
      ? 'How long it takes, taken off'
      : `How long it takes, ${minutesInWords(nowMinutes)}`);
  }

  return changes;
}

export function describeChange(before, after) {
  const changes = changedFields(before, after);
  if (changes.length === 0) return 'Saved with no changes';
  if (changes.length <= 3) return changes.join(', ');
  return `${changes.slice(0, 3).join(', ')} and ${changes.length - 3} more`;
}

// --- a client's documentation, as a whole -------------------------------------

export function fileByDomain(documents = [], domains = []) {
  const byId = new Map(domains.map((d) => [d.id, d]));
  const groups = new Map();

  for (const document of documents) {
    const key = document.domainId ?? null;
    if (!groups.has(key)) {
      groups.set(key, {
        domainId: key,
        // A document nobody filed is not an error and is not hidden. It is
        // a job, and it belongs at the bottom of the same screen.
        domainName: key ? (byId.get(key)?.name ?? 'Unknown domain') : 'Not filed yet',
        documents: [],
      });
    }
    groups.get(key).documents.push(document);
  }

  const filed = [...groups.values()].filter((g) => g.domainId !== null);
  const unfiled = groups.get(null);

  filed.sort((a, b) => {
    const pa = byId.get(a.domainId)?.position ?? 0;
    const pb = byId.get(b.domainId)?.position ?? 0;
    return pa - pb || a.domainName.localeCompare(b.domainName);
  });

  return unfiled ? [...filed, unfiled] : filed;
}

export function coverage(documents = [], now = new Date()) {
  let empty = 0;
  let overdue = 0;
  let drafts = 0;
  for (const document of documents) {
    if (!describedness(document.body).explained) empty += 1;
    if (reviewState(document, now).state === 'overdue') overdue += 1;
    if (document.status === 'draft') drafts += 1;
  }
  return { total: documents.length, empty, overdue, drafts };
}

export { freshness };

// --- what "applies everywhere" looks like from a client's page ---------------
//
// Glyn, 07/12/2026: "I would also not want to show all universal
// documents at a client level. That would create a lot of noise."
//
// He is right, and the noise gets worse as the product works. Every
// universal guide written makes every client page longer without
// saying anything new about any client. At forty of them the list of
// things written about this client is below the fold, under a list of
// things written about nobody in particular.
//
// But one part of it is a fact about this client and has to stay: the
// ones they do differently. "We do not do backups that way" is exactly
// the thing somebody needs to see before following the standard guide
// at 2am, and it is the reason instead_of_id exists at all.
//
// So the page gets a count and the exceptions. The count is honest
// about what is not shown, and Knowledge is where the rest live.
export function universalSummary(universal = [], exceptions = new Map()) {
  const departures = [];

  for (const document of universal) {
    const instead = exceptions instanceof Map
      ? exceptions.get(document.id)
      : exceptions?.[document.id];
    if (!instead) continue;
    departures.push({
      // The universal document being departed from.
      id: document.id,
      title: document.title,
      domainId: document.domainId ?? null,
      domainName: document.domainName ?? null,
      // What this client does instead, which is where the link goes.
      instead: {
        id: instead.id,
        title: instead.title,
        status: instead.status ?? null,
      },
    });
  }

  departures.sort((a, b) => String(a.title).localeCompare(String(b.title)));

  return {
    total: universal.length,
    // Separate from total rather than derived from the array length,
    // because the screen says both numbers in one sentence and
    // working one out from the other is how they end up disagreeing.
    exceptionCount: departures.length,
    exceptions: departures,
  };
}
