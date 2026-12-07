// Sorting a table of documentation, and the two places it lies.
//
// A column heading is a promise that the column means something, and
// a sort is the strongest form of that promise: it says these are in
// order by this thing. Two ways that goes wrong here, both of them
// quiet.
//
// A date that is missing is not a date at the beginning of time. Sort
// by review with nulls as zero and every document nobody set a review
// date on sits at the top of "most overdue", which is the opposite of
// what is true: nobody said it was due, so nothing is late. Absent is
// not empty, in a sort as much as on a screen.
//
// And reversing a sort must not reverse the tie break, or two
// documents sharing a date swap places each time somebody clicks the
// heading twice, and the list looks like it is still loading.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SORTS, SORT_KEYS, defaultDirection, sortDocuments,
  findDocuments, tallyDocuments,
} from '../public/finding.js';

const rows = (documents) => documents.map((document) => ({ document, hit: null }));
const titles = (sorted) => sorted.map((r) => r.document.title);

const library = [
  {
    id: 'a', title: 'Apple', kind: 'how-to', status: 'current',
    domainId: 'd-net', domainName: 'Network', domainPosition: 20,
    siteId: 's1', siteName: 'Head office',
    reviewDue: '2026-03-01', updatedAt: '2026-01-01T00:00:00Z', tags: ['vpn'],
  },
  {
    id: 'b', title: 'Banana', kind: 'reference', status: 'draft',
    domainId: 'd-id', domainName: 'Identity', domainPosition: 10,
    siteId: null, siteName: null,
    reviewDue: null, updatedAt: '2026-06-01T00:00:00Z', tags: [],
  },
  {
    id: 'c', title: 'Cherry', kind: 'troubleshooting', status: 'superseded',
    domainId: null, domainName: null, domainPosition: null,
    siteId: 's2', siteName: 'Warehouse',
    reviewDue: '2025-01-01', updatedAt: '2026-03-01T00:00:00Z', tags: ['dns'],
  },
];

describe('the columns themselves', () => {
  it('are the seven the table draws, each with a sensible first direction', () => {
    assert.deepEqual(SORT_KEYS,
      ['title', 'kind', 'domain', 'site', 'status', 'review', 'updated']);
    // Dates open at the interesting end. A list of documents sorted by
    // "updated, oldest first" is nobody's first question.
    assert.equal(defaultDirection('updated'), 'desc');
    assert.equal(defaultDirection('title'), 'asc');
    assert.equal(defaultDirection('review'), 'asc');
  });

  it('every column has a name a person can read', () => {
    assert.ok(SORTS.every((s) => typeof s.name === 'string' && s.name.length > 1));
  });
});

describe('sorting by each column', () => {
  it('title, alphabetically', () => {
    assert.deepEqual(titles(sortDocuments(rows(library), { by: 'title', dir: 'asc' })),
      ['Apple', 'Banana', 'Cherry']);
    assert.deepEqual(titles(sortDocuments(rows(library), { by: 'title', dir: 'desc' })),
      ['Cherry', 'Banana', 'Apple']);
  });

  it('domain, in the order the domains are shown rather than alphabetically', () => {
    // Identity is position 10 and Network is 20, so Identity leads
    // even though N comes before I is false and A comes before B is
    // not the question. The table and the grouped list have to agree.
    const sorted = titles(sortDocuments(rows(library), { by: 'domain', dir: 'asc' }));
    assert.deepEqual(sorted, ['Banana', 'Apple', 'Cherry']);
  });

  it('domain puts the unfiled pile last, whichever way it is sorted', () => {
    // "Wherever it turns up", as the grouped list already has it. An
    // unfiled document is not the first domain alphabetically or the
    // last one, it is a thing nobody has filed.
    for (const dir of ['asc', 'desc']) {
      const sorted = sortDocuments(rows(library), { by: 'domain', dir });
      assert.equal(sorted.at(-1).document.domainId, null, `sorted ${dir}`);
    }
  });

  it('site, with the whole client first', () => {
    // Not an absence sorted last. A document about the whole client
    // is the broadest thing in the list, not the least filed.
    assert.deepEqual(titles(sortDocuments(rows(library), { by: 'site', dir: 'asc' })),
      ['Banana', 'Apple', 'Cherry']);
  });

  it('status, draft then current then superseded', () => {
    assert.deepEqual(titles(sortDocuments(rows(library), { by: 'status', dir: 'asc' })),
      ['Banana', 'Apple', 'Cherry']);
  });

  it('updated, newest first by default', () => {
    assert.deepEqual(titles(sortDocuments(rows(library), { by: 'updated' })),
      ['Banana', 'Cherry', 'Apple']);
  });
});

describe('a date that is not there', () => {
  it('sorts last ascending, where it is not the most overdue', () => {
    const sorted = sortDocuments(rows(library), { by: 'review', dir: 'asc' });
    assert.deepEqual(titles(sorted), ['Cherry', 'Apple', 'Banana']);
    assert.equal(sorted.at(-1).document.reviewDue, null);
  });

  it('sorts last descending too, where it is not the furthest away', () => {
    // The same row at the same end both times. Missing is not a value
    // at one extreme, it is the absence of one, and flipping the
    // direction does not turn "nobody said" into "said a long time
    // ago".
    const sorted = sortDocuments(rows(library), { by: 'review', dir: 'desc' });
    assert.deepEqual(titles(sorted), ['Apple', 'Cherry', 'Banana']);
    assert.equal(sorted.at(-1).document.reviewDue, null);
  });

  it('and a date that is nonsense is treated as missing, not as the epoch', () => {
    const broken = [...library, {
      id: 'x', title: 'Zucchini', kind: 'how-to', status: 'current',
      reviewDue: 'not a date', updatedAt: '2026-01-01T00:00:00Z',
    }];
    const sorted = sortDocuments(rows(broken), { by: 'review', dir: 'asc' });
    assert.equal(sorted.at(-1).document.title, 'Zucchini');
  });
});

describe('ties', () => {
  const sameDay = rows([
    { id: '1', title: 'Second', reviewDue: '2026-01-01', status: 'current' },
    { id: '2', title: 'First', reviewDue: '2026-01-01', status: 'current' },
    { id: '3', title: 'Third', reviewDue: '2026-01-01', status: 'current' },
  ]);

  it('break on the title, so the order is the same every time', () => {
    assert.deepEqual(titles(sortDocuments(sameDay, { by: 'review', dir: 'asc' })),
      ['First', 'Second', 'Third']);
  });

  it('break the same way when the sort is reversed', () => {
    // The thing being reversed is the column, not the tie break. If
    // this flipped too, clicking a heading twice would reshuffle rows
    // that have nothing to choose between them.
    assert.deepEqual(titles(sortDocuments(sameDay, { by: 'review', dir: 'desc' })),
      ['First', 'Second', 'Third']);
  });
});

describe('what sortDocuments refuses to break', () => {
  it('leaves the array it was given alone', () => {
    const given = rows(library);
    const order = given.map((r) => r.document.id);
    sortDocuments(given, { by: 'title', dir: 'desc' });
    assert.deepEqual(given.map((r) => r.document.id), order,
      'the caller holds the unfiltered list, and reordering it under them breaks a screen elsewhere');
  });

  it('falls back to a real column when asked for one that does not exist', () => {
    const sorted = sortDocuments(rows(library), { by: 'whatever' });
    assert.equal(sorted.length, 3);
  });

  it('survives an empty list and no arguments', () => {
    assert.deepEqual(sortDocuments(), []);
    assert.deepEqual(sortDocuments([], { by: 'title' }), []);
  });
});

describe('filtering to one site', () => {
  it('finds the documents about that site', () => {
    assert.deepEqual(findDocuments(library, { siteId: 's1' }).map((r) => r.document.id), ['a']);
  });

  it('treats the whole client as a site you can ask for', () => {
    // Somebody on a client with six buildings looking for the
    // documents that are not about any one of them is doing something
    // deliberate, not filtering on an absence.
    assert.deepEqual(findDocuments(library, { siteId: 'whole' }).map((r) => r.document.id), ['b']);
  });
});

describe('the tally, for the chips and the tiles', () => {
  const tally = tallyDocuments(library);

  it('counts the sites with the whole client first', () => {
    assert.deepEqual(tally.sites.map((s) => s.name),
      ['The whole client', 'Head office', 'Warehouse']);
    assert.deepEqual(tally.sites.map((s) => s.count), [1, 1, 1]);
  });

  it('counts what is wrong inside each domain, not just how many there are', () => {
    // A tile saying "Identity, 1 document" and one saying "Identity,
    // 1 document, 1 draft" are different invitations.
    const identity = tally.domains.find((d) => d.name === 'Identity');
    assert.equal(identity.count, 1);
    assert.equal(identity.draft, 1);
    assert.equal(identity.overdue, 0);
  });

  it('counts an overdue review per domain', () => {
    const unfiled = tally.domains.at(-1);
    assert.equal(unfiled.domainId, 'none');
    assert.equal(unfiled.overdue, 1, 'Cherry is due 2025 and nothing says so');
  });
});
