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

  // The systems it names. Somebody searching "Huntress" wants the
  // how-to filed against Huntress, whether or not the word is in the
  // title, and before this it only matched if they had typed it twice.
  for (const system of document_.systems ?? []) {
    const named = String(system?.name ?? '');
    if (named.toLowerCase().includes(needle)) {
      return { where: 'a system it names', extract: extractAround(named, needle) };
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

// Every filter holds either one value or a list of them, on the same
// key. Glyn, 07/12/2026: "Perhaps better to have a drop down filter
// where you can select multiple filter options?"
//
// Within one filter the values are an or. Network and Backup means
// documents in either, because a document in both is a thing no
// document can be, and so is a menu that always returns nothing.
// Between filters it stays an and: Network and overdue means the
// overdue network documents.
function chosen(value) {
  if (Array.isArray(value)) {
    return value.filter((v) => v !== null && v !== undefined && v !== '');
  }
  if (value === null || value === undefined || value === '') return [];
  return [value];
}

export function findDocuments(documents = [], filter = {}) {
  const term = String(filter.q ?? '').trim().toLowerCase();
  const domainIds = chosen(filter.domainId);
  const kinds = chosen(filter.kind);
  const tags = chosen(filter.tag);
  const flags = chosen(filter.flag);
  const siteIds = chosen(filter.siteId);
  const systemIds = chosen(filter.systemId);
  const rows = [];

  for (const document_ of documents) {
    if (domainIds.length) {
      // "none" is a filter and not an absence: somebody looking for
      // what nobody has filed yet is doing housekeeping.
      const mine = document_.domainId ?? 'none';
      if (!domainIds.includes(mine)) continue;
    }
    if (kinds.length && !kinds.includes(document_.kind)) continue;
    if (tags.length) {
      const mine = document_.tags ?? [];
      if (!tags.some((tag) => mine.includes(tag))) continue;
    }
    if (flags.length && !flags.some((flag) => hasFlag(document_, flag))) continue;
    if (siteIds.length) {
      // 'whole' is a filter and not an absence. A document with no
      // site is about the whole client, which is a thing somebody
      // deliberately looks for on a client with six sites.
      const mine = document_.siteId ?? 'whole';
      if (!siteIds.includes(mine)) continue;
    }
    if (systemIds.length) {
      // A document can name several systems, so this is the one filter
      // where the document's own side is a list too. Naming none of
      // them is 'none', a filter rather than an absence: a how-to that
      // says which tool it is about is easier to trust than one that
      // does not, and finding the ones that do not is the job.
      const mine = (document_.systems ?? [])
        .map((system) => String(system?.id ?? ''))
        .filter(Boolean);
      const keys = mine.length ? mine : ['none'];
      if (!systemIds.some((id) => keys.includes(id))) continue;
    }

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
  const sites = new Map();
  const kinds = new Map();
  const tags = new Map();
  const systems = new Map();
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
        // Counted per domain as well as over the whole list, because a
        // tile saying "Network, 14 documents" and a tile saying
        // "Network, 14 documents, 6 of them overdue" are different
        // invitations, and only the second one is honest about what is
        // behind it.
        empty: 0,
        overdue: 0,
        draft: 0,
      });
    }
    const domain = domains.get(key);
    domain.count += 1;
    for (const flag of FLAGS) {
      if (hasFlag(document_, flag.key)) domain[flag.key] += 1;
    }

    const siteKey = document_.siteId ?? 'whole';
    if (!sites.has(siteKey)) {
      sites.set(siteKey, {
        siteId: siteKey,
        name: document_.siteId ? (document_.siteName ?? 'Unknown site') : 'The whole client',
        count: 0,
      });
    }
    sites.get(siteKey).count += 1;

    kinds.set(document_.kind, (kinds.get(document_.kind) ?? 0) + 1);
    for (const tag of document_.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);

    const named = (document_.systems ?? []).filter((system) => system?.id);
    if (!named.length) {
      const nothing = systems.get('none')
        ?? { systemId: 'none', name: 'No system named', count: 0 };
      nothing.count += 1;
      systems.set('none', nothing);
    }
    for (const system of named) {
      const key = String(system.id);
      const seen = systems.get(key) ?? { systemId: key, name: system.name ?? 'A system', count: 0 };
      seen.count += 1;
      systems.set(key, seen);
    }
    for (const flag of FLAGS) {
      if (hasFlag(document_, flag.key)) flags[flag.key] += 1;
    }
  }

  return {
    total: documents.length,
    domains: [...domains.values()]
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    // The whole client first, then the sites by name. Not an absence
    // sorted last: a document about the whole client is the broadest
    // thing here, not the least filed.
    sites: [...sites.values()].sort((a, b) => {
      if (a.siteId === 'whole') return -1;
      if (b.siteId === 'whole') return 1;
      return a.name.localeCompare(b.name);
    }),
    kinds: [...kinds.entries()].map(([key, count]) => ({ key, count })),
    // By name, with the pile nobody filed against a system last,
    // because that one is a job rather than a place.
    systems: [...systems.values()].sort((a, b) => {
      if (a.systemId === 'none') return 1;
      if (b.systemId === 'none') return -1;
      return a.name.localeCompare(b.name);
    }),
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

// --- the table, and what sorting one means ----------------------------------
//
// Glyn, 07/12/2026: "I am think table format, with grid option
// grouping documents but you drill in and table format."
//
// A table is a promise that the column headings are questions you can
// ask. So each of these is a question: which was touched last, what is
// overdue, what is about the warehouse. The grouped view answers "what
// is there"; the table answers "which one".

export const SORTS = Object.freeze([
  { key: 'title', name: 'Title', dir: 'asc' },
  { key: 'kind', name: 'Kind', dir: 'asc' },
  { key: 'domain', name: 'Domain', dir: 'asc' },
  { key: 'site', name: 'Site', dir: 'asc' },
  { key: 'status', name: 'Status', dir: 'asc' },
  // The two people actually sort by, and both of them want the
  // interesting end first.
  { key: 'review', name: 'Review', dir: 'asc' },
  { key: 'updated', name: 'Updated', dir: 'desc' },
]);

export const SORT_KEYS = Object.freeze(SORTS.map((s) => s.key));

export function defaultDirection(key) {
  return SORTS.find((s) => s.key === key)?.dir ?? 'asc';
}

const text_ = (v) => String(v ?? '');
const compareText = (a, b) => text_(a).localeCompare(text_(b), undefined, { sensitivity: 'base' });

// A date that is not there is not a date at the beginning of time.
//
// Sorting by review with nulls treated as zero puts every document
// nobody set a review date on at the top of "most overdue", which is
// the opposite of true: nobody said it was due, so nobody is late.
// Missing sorts last in both directions, deliberately, and the column
// says "no date" rather than leaving the cell blank.
function compareDates(a, b) {
  const x = a ? new Date(a).getTime() : null;
  const y = b ? new Date(b).getTime() : null;
  const xBad = x === null || Number.isNaN(x);
  const yBad = y === null || Number.isNaN(y);
  if (xBad && yBad) return 0;
  if (xBad) return 1;
  if (yBad) return -1;
  return x - y;
}

// Which values are an absence rather than one end of the range.
//
// Held out of the direction entirely: last ascending and last
// descending. Doing this inside the comparator and then multiplying
// by the direction is the bug, because it turns "nobody said when
// this is due" into "due longer ago than anything else" the moment
// somebody clicks the heading a second time.
//
// A site is not in here. "The whole client" is a real answer and a
// broader one than any building, so it sorts first ascending and last
// descending like any other value.
function isMissing(key, document_) {
  if (key === 'review') {
    if (!document_.reviewDue) return true;
    return Number.isNaN(new Date(document_.reviewDue).getTime());
  }
  if (key === 'updated') {
    if (!document_.updatedAt) return true;
    return Number.isNaN(new Date(document_.updatedAt).getTime());
  }
  // Not filed yet is a job rather than a place, and it sorts last
  // wherever it turns up. Which is what the grouped list already
  // does, so the table has to do it too or the two disagree.
  if (key === 'domain') return !document_.domainId;
  return false;
}

const STATUS_ORDER = { draft: 0, current: 1, superseded: 2 };

function compareBy(key, a, b) {
  switch (key) {
    case 'kind': return compareText(a.kind, b.kind);
    case 'domain':
      // By the order the domains are shown in, not alphabetically, so
      // a table sorted by domain and a list grouped by domain put them
      // in the same order. The unfiled pile never reaches here: it is
      // held out by isMissing above.
      return (a.domainPosition ?? 0) - (b.domainPosition ?? 0)
        || compareText(a.domainName, b.domainName);
    case 'site':
      // The whole client first. See the sites tally for why that is
      // not the same as "no value".
      if (!a.siteId && !b.siteId) return 0;
      if (!a.siteId) return -1;
      if (!b.siteId) return 1;
      return compareText(a.siteName, b.siteName);
    case 'status':
      return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    case 'review': return compareDates(a.reviewDue, b.reviewDue);
    case 'updated': return compareDates(a.updatedAt, b.updatedAt);
    default: return compareText(a.title, b.title);
  }
}

// Rows in, rows out: the same `{ document, hit }` shape findDocuments
// returns, so the two compose without the screen unpacking anything.
// A copy, not a sort in place, because the caller's array is the
// unfiltered list and reordering it under them is a bug that shows up
// three screens away.
export function sortDocuments(rows = [], { by = 'updated', dir } = {}) {
  const key = SORT_KEYS.includes(by) ? by : 'updated';
  const direction = dir === 'asc' || dir === 'desc' ? dir : defaultDirection(key);
  const sign = direction === 'desc' ? -1 : 1;

  return [...rows].sort((left, right) => {
    const a = left.document ?? left;
    const b = right.document ?? right;

    // Before the direction is applied, never after. See isMissing.
    const missing = (isMissing(key, a) ? 1 : 0) - (isMissing(key, b) ? 1 : 0);
    if (missing !== 0) return missing;

    const by_ = compareBy(key, a, b);
    // Reversing a sort must not reverse the tie break as well, or two
    // documents with the same date swap places every time somebody
    // clicks the heading twice and the list looks unstable.
    if (by_ !== 0) return by_ * sign;
    return compareText(a.title, b.title);
  });
}
