// Finding one document among a hundred.
//
// Glyn, 03/12/2026: "a client might have 10 documents or might have a
// 100. Same with our global documentation catalogue. We need to have
// easy to search and view structure based on folder or groups etc.
// Technology domain makes sense so you can find documentation."
//
// The structure is the technology domain. It is already how a client's
// documentation is filed and already how the standards are organised,
// and a folder tree beside it would mean two answers to "where does
// this live", of which the wrong one is always the one somebody chose.
//
// Searching covers everything a person half remembers, the words
// inside the document included, and a result says which part of it
// matched. A row in the list for no visible reason is a row nobody
// trusts.
//
// Here rather than in src/domain because the browser is what runs it,
// and app.js is a module: the test imports this same file rather than
// a copy of it, the way public/markdown.js is tested. The screen
// already holds every document, so filtering is a loop and not a round
// trip. A filter that costs a request is a filter people stop using.
// At a few hundred documents for one client that stops being true, and
// the answer then is a query, not a faster loop.

// How much of a line to show around a match: enough to read the phrase
// it sits in, short enough to stay on one line.
const EXTRACT_SPAN = 55;

const sectionsOf = (body) => (Array.isArray(body?.sections) ? body.sections : []);
const prerequisitesOf = (body) => (Array.isArray(body?.prerequisites) ? body.prerequisites : []);
const lineOf = (item) => (typeof item === 'string' ? item : (item?.text ?? ''));

// The words either side of the match, as three pieces rather than
// marked up text, so a screen can emphasise the middle one without
// anybody building HTML out of a document's contents.
export function extractAround(text, term, span = EXTRACT_SPAN) {
  const haystack = String(text ?? '');
  const needle = String(term ?? '').toLowerCase();
  if (!needle) return null;
  const at = haystack.toLowerCase().indexOf(needle);
  if (at < 0) return null;

  const from = Math.max(0, at - span);
  const to = Math.min(haystack.length, at + needle.length + span);
  return {
    before: (from > 0 ? '…' : '') + haystack.slice(from, at),
    // What the document says, not what was typed into the box. A
    // search for "exchange" that highlights "exchange" in a line
    // reading "Exchange" is quietly rewriting the document.
    match: haystack.slice(at, at + needle.length),
    after: haystack.slice(at + needle.length, to) + (to < haystack.length ? '…' : ''),
  };
}

// Where the term was found, looked for in the order a person expects:
// what the document is called, then what it says it is for, then how
// it is filed, then the words in it.
//
// The first hit wins and the rest are not looked at. A document that
// matches on its title does not have to explain itself.
export function searchHit(document_ = {}, term = '') {
  const needle = String(term ?? '').trim().toLowerCase();
  if (!needle) return null;

  const named = [
    ['the title', document_.title],
    ['the purpose', document_.summary],
    ['the domain', document_.domainName],
    ['the site', document_.siteName],
    ['what it stands in for', document_.insteadOfTitle],
  ];
  for (const [where, value] of named) {
    if (value && String(value).toLowerCase().includes(needle)) {
      return { where, extract: extractAround(value, needle) };
    }
  }

  for (const tag of document_.tags ?? []) {
    if (String(tag).toLowerCase().includes(needle)) {
      return { where: 'a tag', extract: extractAround(tag, needle) };
    }
  }

  const sections = sectionsOf(document_.body);

  // Headings before bodies, because a heading is what the document
  // calls that part, and so is the stronger answer.
  for (const section of sections) {
    const title = String(section?.title ?? '');
    if (title.toLowerCase().includes(needle)) {
      return { where: `a heading, ${title}`, extract: extractAround(title, needle) };
    }
  }
  for (const prereq of prerequisitesOf(document_.body)) {
    const line = lineOf(prereq);
    if (line.toLowerCase().includes(needle)) {
      return { where: 'before you start', extract: extractAround(line, needle) };
    }
  }
  for (const section of sections) {
    const body = String(section?.text ?? '');
    if (body.toLowerCase().includes(needle)) {
      return { where: String(section?.title ?? 'the document'), extract: extractAround(body, needle) };
    }
  }

  return null;
}

// The three states worth filtering to, which are the three the
// coverage line already counts. A number on the screen that cannot be
// clicked is a fact; one that can is a way in.
export const FLAGS = [
  { key: 'empty', name: 'nothing written' },
  { key: 'overdue', name: 'overdue a review' },
  { key: 'draft', name: 'still a draft' },
];

// The server worked these out when it drew the row, and it is the one
// that knows what today is. Taking them off the row rather than
// recomputing them keeps the chip and the list saying the same thing.
// The fallback is for a payload that carries no state at all, and it
// answers from the document rather than guessing.
function explained(document_) {
  const said = document_.state?.content?.explained ?? document_.content?.explained;
  if (typeof said === 'boolean') return said;
  return sectionsOf(document_.body).some((s) => Boolean(String(s?.text ?? '').trim()));
}

function overdue(document_) {
  const said = document_.state?.review?.state ?? document_.review?.state;
  if (typeof said === 'string') return said === 'overdue';
  if (!document_.reviewDue) return false;
  const due = new Date(document_.reviewDue);
  return !Number.isNaN(due.getTime()) && due.getTime() < Date.now();
}

export function hasFlag(document_, flag) {
  if (flag === 'empty') return !explained(document_);
  if (flag === 'overdue') return overdue(document_);
  if (flag === 'draft') return document_.status === 'draft';
  return true;
}

export function findDocuments(documents = [], filter = {}) {
  const term = String(filter.q ?? '').trim().toLowerCase();
  const rows = [];

  for (const document_ of documents) {
    if (filter.domainId) {
      // "none" is a filter and not an absence: somebody looking for
      // what nobody has filed yet is doing housekeeping.
      const mine = document_.domainId ?? 'none';
      if (mine !== filter.domainId) continue;
    }
    if (filter.kind && document_.kind !== filter.kind) continue;
    if (filter.tag && !(document_.tags ?? []).includes(filter.tag)) continue;
    if (filter.flag && !hasFlag(document_, filter.flag)) continue;

    if (!term) {
      rows.push({ document: document_, hit: null });
      continue;
    }
    const hit = searchHit(document_, term);
    if (hit) rows.push({ document: document_, hit });
  }

  return rows;
}

// What the chips say, counted over everything rather than over what is
// left after the other filters. A count that changes as you click is a
// count you cannot use to decide where to click.
export function tallyDocuments(documents = []) {
  const domains = new Map();
  const kinds = new Map();
  const tags = new Map();
  const flags = { empty: 0, overdue: 0, draft: 0 };

  for (const document_ of documents) {
    const key = document_.domainId ?? 'none';
    if (!domains.has(key)) {
      domains.set(key, {
        domainId: key,
        name: document_.domainId ? (document_.domainName ?? 'Unknown domain') : 'Not filed yet',
        // The unfiled pile sorts last wherever it turns up, because it
        // is a job rather than a place.
        position: document_.domainId ? (document_.domainPosition ?? 0) : Number.MAX_SAFE_INTEGER,
        count: 0,
      });
    }
    domains.get(key).count += 1;

    kinds.set(document_.kind, (kinds.get(document_.kind) ?? 0) + 1);
    for (const tag of document_.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    for (const flag of FLAGS) {
      if (hasFlag(document_, flag.key)) flags[flag.key] += 1;
    }
  }

  return {
    total: documents.length,
    domains: [...domains.values()]
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    kinds: [...kinds.entries()].map(([key, count]) => ({ key, count })),
    tags: [...tags.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    flags,
  };
}

// The groups, in the order they are drawn: filed by domain, each in
// the order the rows arrived, with whatever nobody filed at the end.
export function groupByDomain(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.document.domainId ?? 'none';
    if (!groups.has(key)) {
      groups.set(key, {
        domainId: key,
        name: row.document.domainId
          ? (row.document.domainName ?? 'Unknown domain')
          : 'Not filed yet',
        position: row.document.domainId
          ? (row.document.domainPosition ?? 0)
          : Number.MAX_SAFE_INTEGER,
        rows: [],
      });
    }
    groups.get(key).rows.push(row);
  }
  return [...groups.values()]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
}
