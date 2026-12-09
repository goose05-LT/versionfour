// What a site page shows. Pure, so no database and no network.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  ADDRESS_SENTENCE,
  addressState,
  completeness,
  splitBySite,
  unfiledSentence,
} from '../src/domain/sites.js';

describe('the address', () => {
  test('a site whose detail was never fetched says so', () => {
    // The failure this prevents: a blank address read as "this site has
    // no address", when the truth is that nobody asked Halo for it.
    const state = addressState({ address: {}, detailFetchedAt: null });
    assert.equal(state, 'notFetched');
    assert.match(ADDRESS_SENTENCE.notFetched, /have not pulled/);
  });

  test('a site Halo was asked about and had nothing for is different', () => {
    const state = addressState({ address: {}, detailFetchedAt: new Date() });
    assert.equal(state, 'none');
    assert.match(ADDRESS_SENTENCE.none, /no address/);
  });

  test('an address that is there is just there', () => {
    assert.equal(
      addressState({ address: { lines: ['12 Example St'], postcode: '6000' } }),
      'recorded',
    );
  });

  test('a lines array of empty strings is not an address', () => {
    assert.equal(addressState({ address: { lines: ['', '  '] }, detailFetchedAt: new Date() }), 'none');
  });

  test('a site written down here is a fourth state, not a Halo one', () => {
    // The failure this prevents: a hand-written site, which Halo has
    // never heard of and never will, telling somebody its address has
    // "never been fetched from Halo". That is not a gap in the sync. It
    // is a gap in what we typed, and only one of those gets fixed by
    // running an import.
    const state = addressState({ address: {}, detailFetchedAt: null, source: 'hand' });
    assert.equal(state, 'notTyped');
    assert.doesNotMatch(ADDRESS_SENTENCE.notTyped, /fetch/);
    assert.match(ADDRESS_SENTENCE.notTyped, /rather than imported/);
  });

  test('a hand-written site with an address typed in is just recorded', () => {
    assert.equal(
      addressState({ address: { lines: ['12 Example St'] }, source: 'hand' }),
      'recorded',
    );
  });
});

describe('splitting by site', () => {
  const here = 'site-1';
  const rows = [
    { id: 'a', siteId: 'site-1' },
    { id: 'b', siteId: 'site-2' },
    { id: 'c', siteId: null },
    { id: 'd' },
    { id: 'e', siteId: 'site-1' },
  ];

  test('keeps this site, the unfiled, and the rest apart', () => {
    const { atSite, unfiled, elsewhere } = splitBySite(rows, here);
    assert.deepEqual(atSite.map((r) => r.id), ['a', 'e']);
    // A missing siteId and an explicit null are the same fact.
    assert.deepEqual(unfiled.map((r) => r.id), ['c', 'd']);
    assert.equal(elsewhere, 1);
  });

  test('never puts another site\'s record on this site', () => {
    // The one that matters. Somebody reading the wrong subnet at 2am
    // because a page was being helpful is the failure here.
    const { atSite, unfiled } = splitBySite(rows, here);
    assert.ok(![...atSite, ...unfiled].some((r) => r.siteId === 'site-2'));
  });

  test('with no site asked for, nothing is this site\'s', () => {
    const { atSite, unfiled, elsewhere } = splitBySite(rows, null);
    assert.deepEqual(atSite, []);
    assert.equal(unfiled.length, 2);
    assert.equal(elsewhere, 3);
  });

  test('is safe on nothing at all', () => {
    assert.deepEqual(splitBySite(), { atSite: [], unfiled: [], elsewhere: 0 });
  });

  test('the unfiled sentence does not claim they are here', () => {
    const one = unfiledSentence('network', 'networks', 1);
    assert.match(one, /without a site/);
    assert.match(one, /may or may not be here/);
    // One network is, three networks are. The screen had this wrong
    // for about a minute and it read like a broken template.
    assert.match(one, /^1 network is/);
    assert.match(unfiledSentence('network', 'networks', 3), /^3 networks are/);
  });
});

test('completeness counts rather than scores', () => {
  // A score of 60 per cent hides which of the four is the nought, and
  // the nought is the only part anybody can act on.
  const counted = completeness({ contacts: [1, 2], networks: [], documents: [1], assets: [] });
  assert.deepEqual(counted, {
    contacts: 2, networks: 0, documents: 1, assets: 0, empty: false,
  });
  assert.equal(completeness().empty, true);
});
