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
    sections: Object.freeze(['Overview', 'Prerequisites', 'Steps', 'Internal notes']),
  }),
  Object.freeze({
    key: 'troubleshooting',
    name: 'Troubleshooting',
    prefix: 'Troubleshooting ',
    hint: 'What to do when something is broken. "Troubleshooting Outlook disconnections".',
    sections: Object.freeze(['Overview', 'Symptoms', 'Checks', 'Fixes', 'Internal notes']),
  }),
  Object.freeze({
    key: 'reference',
    name: 'Reference',
    prefix: null,
    hint: 'What a thing is and how it is set up. Name the thing, not the task: "Backup design".',
    sections: Object.freeze(['Overview', 'Details', 'Internal notes']),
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
  const clean = cleanLine(title);
  if (!clean) return { ok: false, title: null, error: 'a document needs a title' };
  if (!entry) return { ok: true, title: clean, error: null };

  const starts = (value, prefix) => value.toLowerCase().startsWith(prefix.toLowerCase());

  if (entry.prefix) {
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

  return { sections };
}

export function bodyForStorage(body) {
  const { sections } = normaliseBody(body);
  // Empty sections are kept. Somebody who adds a heading and comes back
  // tomorrow to fill it in has to find it still there, and an empty heading
  // on the screen is a visible question rather than a silent absence.
  return { sections: sections.map((s) => ({ key: s.key, title: s.title, text: s.text })) };
}

export function addSection(body, title) {
  const clean = cleanLine(title, 120);
  if (!clean) {
    const err = new Error('a section needs a heading');
    err.status = 400;
    throw err;
  }
  const { sections } = normaliseBody(body);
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
  return bodyForStorage({ sections: [...sections, { key, title: clean, text: null }] });
}

export function removeSection(body, key) {
  const { sections } = normaliseBody(body);
  if (!sections.some((s) => s.key === key)) {
    const err = new Error('no such section');
    err.status = 404;
    throw err;
  }
  return bodyForStorage({ sections: sections.filter((s) => s.key !== key) });
}

export function setSection(body, key, { title, text } = {}) {
  const { sections } = normaliseBody(body);
  if (!sections.some((s) => s.key === key)) {
    const err = new Error('no such section');
    err.status = 404;
    throw err;
  }
  return bodyForStorage({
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
