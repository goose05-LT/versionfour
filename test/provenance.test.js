import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HAND,
  isHandWritten,
  ageInHours,
  freshness,
  describeSource,
  countFreshness,
} from '../src/domain/provenance.js';

const NOW = new Date('2026-11-22T10:00:00Z');
const hoursAgo = (n) => new Date(NOW.getTime() - (n * 60 * 60 * 1000)).toISOString();

test('nothing written down is hand written by default', () => {
  assert.equal(isHandWritten(undefined), true);
  assert.equal(isHandWritten(HAND), true);
  assert.equal(isHandWritten('unifi'), false);
});

test('never fetched is null, not zero', () => {
  assert.equal(ageInHours(null, NOW), null);
  assert.equal(ageInHours(hoursAgo(3), NOW), 3);
});

test('never fetched is its own state and is not stale', () => {
  const never = freshness(null, NOW);
  assert.equal(never.state, 'never');
  assert.equal(never.stale, false);

  assert.equal(freshness(hoursAgo(2), NOW).state, 'fresh');
  assert.equal(freshness(hoursAgo(100), NOW).state, 'stale');
  assert.equal(freshness(hoursAgo(100), NOW).stale, true);
});

test('a rubbish date is treated as never, not as 1970', () => {
  assert.equal(freshness('not a date', NOW).state, 'never');
});

// The whole reason this module exists.
test('never fetched never reads as nothing to fetch', () => {
  const described = describeSource(
    { source: 'unifi', systemName: 'Unifi', lastFetchedAt: null }, NOW,
  );
  assert.equal(described.state, 'never');
  assert.match(described.detail, /not what is not there/);
  assert.equal(described.stale, false);
});

test('hand written says so, and says an import will not overwrite it', () => {
  const described = describeSource({ source: HAND }, NOW);
  assert.equal(described.label, 'Written by hand');
  assert.match(described.detail, /will not overwrite/);
});

test('a fetch that is too old says so in the same sentence', () => {
  const fresh = describeSource(
    { source: 'ninja', systemName: 'NinjaRMM', lastFetchedAt: hoursAgo(2) }, NOW,
  );
  assert.equal(fresh.stale, false);
  assert.match(fresh.detail, /2 hours ago/);

  const old = describeSource(
    { source: 'ninja', systemName: 'NinjaRMM', lastFetchedAt: hoursAgo(72) }, NOW,
  );
  assert.equal(old.stale, true);
  assert.match(old.detail, /3 days ago/);
  assert.match(old.detail, /older than it should be/);
});

test('an hour old reads as the last hour rather than 0 hours ago', () => {
  const described = describeSource(
    { source: 'unifi', lastFetchedAt: new Date(NOW.getTime() - 60000).toISOString() }, NOW,
  );
  assert.match(described.detail, /in the last hour/);
});

test('counting keeps the five states apart', () => {
  const counts = countFreshness([
    { source: HAND },
    // Shipped with the product. Never fetched is true of it and would
    // read as a sync that has not run, so it is counted apart.
    { source: 'catalogue' },
    { source: 'unifi', lastFetchedAt: hoursAgo(1) },
    { source: 'unifi', lastFetchedAt: hoursAgo(200) },
    { source: 'unifi', lastFetchedAt: null },
    { source: 'unifi', lastFetchedAt: null },
  ], NOW);

  assert.deepEqual(counts, { hand: 1, catalogue: 1, fresh: 1, stale: 1, never: 2, total: 6 });
});

test('a catalogue record says it came with the product', () => {
  const described = describeSource({ source: 'catalogue' }, NOW);
  assert.equal(described.state, 'catalogue');
  assert.doesNotMatch(described.detail, /never fetched/i);
  assert.match(described.detail, /nothing will overwrite it/i);
});
