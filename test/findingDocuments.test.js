// Finding one document among a hundred.
//
// Imported straight from public/, the way the markdown tests are: app.js
// is a module, so the browser and this test read the same file and
// there is no second copy to drift.
//
// These are the rules that decide whether a document is on the screen
// at all, which makes them worth testing more than most: a filter that
// wrongly drops one looks exactly like a client who never had it, and
// nobody finds out until the night they need it.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractAround,
  searchHit,
  findDocuments,
  tallyDocuments,
  groupByDomain,
  hasFlag,
  FLAGS,
} from '../public/finding.js';

const ELLIPSIS = '…';

function doc(over = {}) {
  return {
    id: over.id ?? 'a',
    title: 'How to restore a mailbox',
    summary: 'Getting a deleted mailbox back from the recycle bin.',
    kind: 'how-to',
    status: 'current',
    tags: [],
    domainId: 'd-mail',
    domainName: 'Email and collaboration',
    domainPosition: 3,
    body: { sections: [{ key: 'steps', title: 'Steps', text: 'Open the Exchange admin centre.' }] },
    ...over,
  };
}

test('extractAround', async (t) => {
  await t.test('gives the words either side of the match', () => {
    const out = extractAround('the quick brown fox jumps', 'brown');
    assert.equal(out.before, 'the quick ');
    assert.equal(out.match, 'brown');
    assert.equal(out.after, ' fox jumps');
  });

  await t.test('shows what the document says, not what was typed in the box', () => {
    const out = extractAround('Open the Exchange admin centre', 'exchange');
    assert.equal(out.match, 'Exchange');
  });

  await t.test('says there is more on either side', () => {
    const long = `${'x'.repeat(200)}needle${'y'.repeat(200)}`;
    const out = extractAround(long, 'needle');
    assert.ok(out.before.startsWith(ELLIPSIS));
    assert.ok(out.after.endsWith(ELLIPSIS));
  });

  await t.test('does not claim there is more when there is not', () => {
    const out = extractAround('short line', 'short');
    assert.ok(!out.before.includes(ELLIPSIS));
    assert.ok(!out.after.includes(ELLIPSIS));
  });

  await t.test('is nothing when the term is not there', () => {
    assert.equal(extractAround('a line', 'zzz'), null);
  });

  await t.test('is nothing for an empty term, rather than matching everything', () => {
    assert.equal(extractAround('a line', ''), null);
  });
});

test('searchHit', async (t) => {
  await t.test('the title wins, and says so', () => {
    assert.equal(searchHit(doc(), 'mailbox').where, 'the title');
  });

  await t.test('finds the words inside the document and names the section', () => {
    const hit = searchHit(doc(), 'admin centre');
    assert.equal(hit.where, 'Steps');
    assert.equal(hit.extract.match, 'admin centre');
  });

  await t.test('names the heading when the heading is what matched', () => {
    const hit = searchHit(doc({ body: { sections: [{ title: 'Rollback', text: 'nothing here' }] } }), 'rollback');
    assert.equal(hit.where, 'a heading, Rollback');
  });

  await t.test('finds a tag', () => {
    assert.equal(searchHit(doc({ tags: ['exchange', 'backup'] }), 'backup').where, 'a tag');
  });

  await t.test('finds a prerequisite, because that is where the licence note lives', () => {
    const hit = searchHit(doc({
      body: { prerequisites: [{ key: 'p1', text: 'You need a Global Admin account' }], sections: [] },
    }), 'global admin');
    assert.equal(hit.where, 'before you start');
  });

  await t.test('takes a prerequisite written as a plain string too', () => {
    const hit = searchHit(doc({ body: { prerequisites: ['A spare licence'], sections: [] } }), 'spare licence');
    assert.equal(hit.where, 'before you start');
  });

  await t.test('finds the universal document an exception stands in for', () => {
    const hit = searchHit(doc({ insteadOfTitle: 'How to back up a server' }), 'back up a server');
    assert.equal(hit.where, 'what it stands in for');
  });

  await t.test('does not care about case', () => {
    assert.ok(searchHit(doc(), 'MAILBOX'));
    assert.ok(searchHit(doc(), 'ExChAnGe'));
  });

  await t.test('is nothing when the word is nowhere in it', () => {
    assert.equal(searchHit(doc(), 'firewall'), null);
  });

  await t.test('is nothing for a blank term, so an empty box is not a search', () => {
    assert.equal(searchHit(doc(), '   '), null);
  });

  await t.test('survives a document with no body at all', () => {
    assert.equal(searchHit({ title: 'Bare' }, 'firewall'), null);
    assert.equal(searchHit({ title: 'Bare' }, 'bare').where, 'the title');
  });
});

test('hasFlag', async (t) => {
  await t.test('takes the answer the server already worked out', () => {
    assert.equal(hasFlag(doc({ state: { content: { explained: false } } }), 'empty'), true);
    assert.equal(hasFlag(doc({ state: { content: { explained: true } } }), 'empty'), false);
    assert.equal(hasFlag(doc({ state: { review: { state: 'overdue' } } }), 'overdue'), true);
    assert.equal(hasFlag(doc({ state: { review: { state: 'ok' } } }), 'overdue'), false);
  });

  await t.test('falls back to the document when the row carries no state', () => {
    assert.equal(hasFlag(doc(), 'empty'), false);
    assert.equal(hasFlag(doc({ body: { sections: [{ title: 'Steps', text: '' }] } }), 'empty'), true);
    assert.equal(hasFlag(doc({ body: { sections: [{ title: 'Steps', text: '   ' }] } }), 'empty'), true);
  });

  await t.test('a document with no review date is not overdue, because nobody said', () => {
    assert.equal(hasFlag(doc(), 'overdue'), false);
    assert.equal(hasFlag(doc({ reviewDue: '2001-01-01' }), 'overdue'), true);
    assert.equal(hasFlag(doc({ reviewDue: '2099-01-01' }), 'overdue'), false);
  });

  await t.test('draft is the status and nothing cleverer', () => {
    assert.equal(hasFlag(doc({ status: 'draft' }), 'draft'), true);
    assert.equal(hasFlag(doc(), 'draft'), false);
  });

  await t.test('the three flags are the three the coverage line counts', () => {
    assert.deepEqual(FLAGS.map((f) => f.key), ['empty', 'overdue', 'draft']);
  });
});

test('findDocuments', async (t) => {
  const all = [
    doc({ id: 'mail' }),
    doc({
      id: 'fw',
      title: 'How to add a firewall rule',
      summary: 'Changing the edge.',
      domainId: 'd-net',
      domainName: 'Network',
      domainPosition: 1,
      body: { sections: [{ title: 'Steps', text: 'Open the Unifi console.' }] },
    }),
    doc({ id: 'loose', title: 'Something nobody filed', domainId: null, domainName: null, domainPosition: null }),
    doc({ id: 'tagged', title: 'How to run a backup', tags: ['veeam'], kind: 'troubleshooting' }),
  ];

  await t.test('no filter is everything, in the order it came', () => {
    const rows = findDocuments(all, {});
    assert.deepEqual(rows.map((r) => r.document.id), ['mail', 'fw', 'loose', 'tagged']);
    assert.equal(rows[0].hit, null);
  });

  await t.test('a domain narrows to that domain', () => {
    assert.deepEqual(findDocuments(all, { domainId: 'd-net' }).map((r) => r.document.id), ['fw']);
  });

  await t.test('"none" finds what nobody has filed, which is a job rather than an absence', () => {
    assert.deepEqual(findDocuments(all, { domainId: 'none' }).map((r) => r.document.id), ['loose']);
  });

  await t.test('kind and tag each narrow', () => {
    assert.deepEqual(findDocuments(all, { kind: 'troubleshooting' }).map((r) => r.document.id), ['tagged']);
    assert.deepEqual(findDocuments(all, { tag: 'veeam' }).map((r) => r.document.id), ['tagged']);
  });

  await t.test('searching keeps only what matched, and says where', () => {
    const rows = findDocuments(all, { q: 'unifi' });
    assert.deepEqual(rows.map((r) => r.document.id), ['fw']);
    assert.equal(rows[0].hit.where, 'Steps');
  });

  await t.test('a search and a filter are both true at once, not either', () => {
    assert.equal(findDocuments(all, { q: 'unifi', domainId: 'd-mail' }).length, 0);
    assert.equal(findDocuments(all, { q: 'unifi', domainId: 'd-net' }).length, 1);
  });

  await t.test('a blank search is not a search', () => {
    assert.equal(findDocuments(all, { q: '   ' }).length, all.length);
  });

  await t.test('nothing in is nothing out, not an error', () => {
    assert.deepEqual(findDocuments(), []);
  });
});

test('tallyDocuments', async (t) => {
  const all = [
    doc({ id: 'mail' }),
    doc({ id: 'fw', domainId: 'd-net', domainName: 'Network', domainPosition: 1 }),
    doc({ id: 'fw2', domainId: 'd-net', domainName: 'Network', domainPosition: 1, status: 'draft' }),
    doc({ id: 'loose', domainId: null, domainName: null, domainPosition: null, tags: ['veeam'] }),
    doc({ id: 'empty', body: { sections: [{ title: 'Steps', text: '' }] }, tags: ['veeam', 'backup'] }),
  ];
  const tally = tallyDocuments(all);

  await t.test('counts every document once', () => {
    assert.equal(tally.total, 5);
    assert.equal(tally.domains.reduce((n, d) => n + d.count, 0), 5);
  });

  await t.test('domains come in the order the standards use, with the unfiled pile last', () => {
    assert.deepEqual(tally.domains.map((d) => d.name),
      ['Network', 'Email and collaboration', 'Not filed yet']);
    assert.deepEqual(tally.domains.map((d) => d.count), [2, 2, 1]);
    assert.equal(tally.domains.at(-1).domainId, 'none');
  });

  await t.test('tags are counted and the busiest comes first', () => {
    assert.deepEqual(tally.tags, [
      { tag: 'veeam', count: 2 },
      { tag: 'backup', count: 1 },
    ]);
  });

  await t.test('the flags are the same numbers the coverage line shows', () => {
    assert.equal(tally.flags.draft, 1);
    assert.equal(tally.flags.empty, 1);
    assert.equal(tally.flags.overdue, 0);
  });

  await t.test('counts nothing without falling over', () => {
    const none = tallyDocuments([]);
    assert.equal(none.total, 0);
    assert.deepEqual(none.domains, []);
    assert.deepEqual(none.tags, []);
  });
});

test('groupByDomain', async (t) => {
  const rows = findDocuments([
    doc({ id: 'mail' }),
    doc({ id: 'loose', domainId: null, domainName: null }),
    doc({ id: 'net', domainId: 'd-net', domainName: 'Network', domainPosition: 1 }),
    doc({ id: 'mail2' }),
  ], {});
  const groups = groupByDomain(rows);

  await t.test('one group per domain, in the standards order', () => {
    assert.deepEqual(groups.map((g) => g.name),
      ['Network', 'Email and collaboration', 'Not filed yet']);
  });

  await t.test('keeps every row, in the order it arrived', () => {
    assert.deepEqual(groups.map((g) => g.rows.map((r) => r.document.id)),
      [['net'], ['mail', 'mail2'], ['loose']]);
  });

  await t.test('no rows is no groups, not one empty one', () => {
    assert.deepEqual(groupByDomain([]), []);
  });
});

// --- which system a document is about ---------------------------------------
//
// Added when the Systems screen in Admin grew a count of the documents
// naming each system, because a count is only worth clicking if the
// screen it lands on can show exactly those rows.

test('filtering by the system a document names', async (t) => {
  const halo = { id: 'sys-halo', name: 'HaloPSA' };
  const ninja = { id: 'sys-ninja', name: 'NinjaRMM' };
  const documents = [
    doc({ id: 'both', systems: [halo, ninja] }),
    doc({ id: 'halo', systems: [halo] }),
    doc({ id: 'none', systems: [] }),
    doc({ id: 'missing' }),
  ];

  await t.test('finds every document that names it', () => {
    const found = findDocuments(documents, { systemId: ['sys-halo'] });
    assert.deepEqual(found.map((r) => r.document.id), ['both', 'halo']);
  });

  await t.test('two systems is an or, not an and', () => {
    const found = findDocuments(documents, { systemId: ['sys-halo', 'sys-ninja'] });
    assert.deepEqual(found.map((r) => r.document.id), ['both', 'halo']);
  });

  await t.test('naming none of them is a filter, not an absence', () => {
    // Finding the how-tos that do not say which tool they are about is
    // the housekeeping job this menu exists for.
    const found = findDocuments(documents, { systemId: ['none'] });
    assert.deepEqual(found.map((r) => r.document.id), ['none', 'missing']);
  });

  await t.test('still an and with the other menus', () => {
    const found = findDocuments(documents, { systemId: ['sys-halo'], kind: ['runbook'] });
    assert.deepEqual(found, []);
  });

  await t.test('searching finds the system name as well as the title', () => {
    const found = findDocuments(documents, { q: 'ninja' });
    assert.deepEqual(found.map((r) => r.document.id), ['both']);
    assert.equal(found[0].hit.where, 'a system it names');
  });

  await t.test('counts them for the menu, with the unnamed pile last', () => {
    const tally = tallyDocuments(documents);
    assert.deepEqual(tally.systems, [
      { systemId: 'sys-halo', name: 'HaloPSA', count: 2 },
      { systemId: 'sys-ninja', name: 'NinjaRMM', count: 1 },
      { systemId: 'none', name: 'No system named', count: 2 },
    ]);
  });
});
