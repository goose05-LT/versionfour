// Picking more than one answer to the same filter.
//
// Glyn, 07/12/2026: "I dont like the fill filters as it is quite
// noisy and lots of choices. Perhaps better to have a drop down
// filter where you can select multiple filter options?"
//
// The menus are the screen's job. The rule underneath them is that a
// filter now holds a list, that a list is an or within one filter and
// still an and between them, and that one value on its own keeps
// working, because the grid tile and the older callers pass one.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { findDocuments } from '../public/finding.js';

const doc = (over = {}) => ({
  id: 'd', title: 'A document', summary: '', kind: 'how-to', status: 'published',
  domainId: 'd-net', domainName: 'Network', siteId: null, tags: [],
  reviewDue: null, body: { sections: [{ key: 's', title: 'Steps', text: 'Words.' }] },
  state: { content: { explained: true }, review: { state: 'ok' } },
  ...over,
});

const library = [
  doc({ id: 'net', domainId: 'd-net', domainName: 'Network', kind: 'how-to', tags: ['unifi'] }),
  doc({ id: 'mail', domainId: 'd-mail', domainName: 'Email', kind: 'runbook', tags: ['exchange'] }),
  doc({ id: 'bak', domainId: 'd-bak', domainName: 'Backup', kind: 'how-to', tags: ['veeam', 'unifi'] }),
  doc({ id: 'loose', domainId: null, domainName: null, kind: 'reference', tags: [] }),
];

const ids = (rows) => rows.map((r) => r.document.id);

describe('one filter holding several values', () => {
  it('is an or, not an and', () => {
    // An and would be nothing at all: no document is filed under two
    // domains, so a menu that anded its ticks would empty the screen
    // the moment somebody ticked a second box.
    assert.deepEqual(ids(findDocuments(library, { domainId: ['d-net', 'd-mail'] })),
      ['net', 'mail']);
  });

  it('still takes one value on its own', () => {
    // The domain grid hands over one tile, and the older callers pass
    // a string. Both have to keep working.
    assert.deepEqual(ids(findDocuments(library, { domainId: 'd-net' })), ['net']);
  });

  it('treats an empty list as no filter at all', () => {
    assert.equal(findDocuments(library, { domainId: [], kind: [], tag: [] }).length, 4);
  });

  it('ignores empty values inside the list', () => {
    // A menu that has just had its last box unticked hands back a
    // list, and a stray '' in one must not quietly match nothing.
    assert.deepEqual(ids(findDocuments(library, { domainId: ['', 'd-mail', null] })), ['mail']);
  });

  it('matches the unfiled pile by name alongside real domains', () => {
    assert.deepEqual(ids(findDocuments(library, { domainId: ['none', 'd-mail'] })),
      ['mail', 'loose']);
  });
});

describe('several filters at once', () => {
  it('stays an and between them', () => {
    // Network or Backup, and a how-to. Both are how-tos, so both.
    assert.deepEqual(ids(findDocuments(library, {
      domainId: ['d-net', 'd-bak'], kind: ['how-to'],
    })), ['net', 'bak']);
  });

  it('narrows rather than widens as a second filter is added', () => {
    const one = findDocuments(library, { domainId: ['d-net', 'd-bak'] }).length;
    const two = findDocuments(library, { domainId: ['d-net', 'd-bak'], tag: ['veeam'] }).length;
    assert.equal(one, 2);
    assert.equal(two, 1);
  });

  it('combines with the search term', () => {
    assert.equal(findDocuments(library, { q: 'document', kind: ['how-to', 'runbook'] }).length, 3);
    assert.equal(findDocuments(library, { q: 'nothing like this', kind: ['how-to'] }).length, 0);
  });
});

describe('tags, where a document can hold several', () => {
  it('matches a document carrying any one of the chosen tags', () => {
    assert.deepEqual(ids(findDocuments(library, { tag: ['veeam', 'exchange'] })), ['mail', 'bak']);
  });

  it('does not list a document twice for matching two of them', () => {
    // 'bak' carries veeam and unifi both. One row, not two.
    assert.deepEqual(ids(findDocuments(library, { tag: ['veeam', 'unifi'] })), ['net', 'bak']);
  });
});

describe('the flags, which overlap rather than partition', () => {
  const mixed = [
    doc({ id: 'ok' }),
    doc({ id: 'draft', status: 'draft' }),
    doc({ id: 'bare', state: { content: { explained: false }, review: { state: 'ok' } } }),
    doc({
      id: 'late',
      state: { content: { explained: true }, review: { state: 'overdue' } },
    }),
  ];

  it('lists a document matching any of the chosen flags', () => {
    assert.deepEqual(ids(findDocuments(mixed, { flag: ['draft', 'overdue'] })), ['draft', 'late']);
  });

  it('counts a document matching two of them once', () => {
    const both = [doc({
      id: 'grim',
      status: 'draft',
      state: { content: { explained: false }, review: { state: 'overdue' } },
    })];
    assert.deepEqual(ids(findDocuments(both, { flag: ['draft', 'empty', 'overdue'] })), ['grim']);
  });
});

describe('sites', () => {
  const sited = [
    doc({ id: 'head', siteId: 's1', siteName: 'Head office' }),
    doc({ id: 'depot', siteId: 's2', siteName: 'Depot' }),
    doc({ id: 'all', siteId: null }),
  ];

  it('takes several sites, and the whole client is one of them', () => {
    assert.deepEqual(ids(findDocuments(sited, { siteId: ['s2', 'whole'] })), ['depot', 'all']);
  });
});
