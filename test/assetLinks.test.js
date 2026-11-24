import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RELATIONS,
  relation,
  validateRelationship,
  describeFor,
  groupByLabel,
} from '../src/domain/assetLinks.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

test('every relation has an inverse, or one end of it cannot be read', () => {
  // The whole design is one row read from both ends. A relation with no
  // inverse would render as a blank on half the pages it appears on.
  for (const r of RELATIONS) {
    assert.ok(r.key, 'a relation with no key');
    assert.ok(r.label, `${r.key} has no label`);
    assert.ok(r.inverse, `${r.key} has no inverse`);
    assert.ok(r.hint, `${r.key} has no hint, so nobody knows when to pick it`);
  }
});

test('a symmetric relation reads the same from both ends', () => {
  const connected = relation('connected_to');
  assert.equal(connected.symmetric, true);
  assert.equal(connected.label, connected.inverse);
});

test('an asset cannot be related to itself', () => {
  const r = validateRelationship(
    { fromAssetId: A, toAssetId: A, relationKey: 'manages' }, { sameClient: true },
  );
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot be related to itself/);
});

test('both ends have to be the same client, and the caller proves it', () => {
  // Not tidiness. Entitlement is checked against one client, so a link
  // across two would be a way to see an asset belonging to a client
  // somebody cannot open.
  const r = validateRelationship(
    { fromAssetId: A, toAssetId: B, relationKey: 'manages' }, { sameClient: false },
  );
  assert.equal(r.ok, false);
  assert.match(r.error, /same client/);
});

test('an unknown relation is refused rather than stored as itself', () => {
  const r = validateRelationship(
    { fromAssetId: A, toAssetId: B, relationKey: 'is friends with' }, { sameClient: true },
  );
  assert.equal(r.ok, false);
});

test('a note is tidied, and an empty one is absent rather than blank', () => {
  const r = validateRelationship(
    { fromAssetId: A, toAssetId: B, relationKey: 'manages', note: '  out of   band  only ' },
    { sameClient: true },
  );
  assert.equal(r.value.note, 'out of band only');

  const empty = validateRelationship(
    { fromAssetId: A, toAssetId: B, relationKey: 'manages', note: '   ' },
    { sameClient: true },
  );
  assert.equal(empty.value.note, null);
});

// --- reading one row from both ends -----------------------------------------

const ROW = {
  id: 'rel-1',
  relation: 'manages',
  fromAssetId: A,
  fromAssetName: 'srv01-ilo',
  fromTypeName: 'Out-of-band Management',
  toAssetId: B,
  toAssetName: 'srv01',
  toTypeName: 'Server',
  note: null,
  source: 'manual',
  version: 1,
};

test('the near end says manages and the far end says is managed by', () => {
  const fromIlo = describeFor(A, [ROW])[0];
  assert.equal(fromIlo.label, 'manages');
  assert.equal(fromIlo.outward, true);
  assert.equal(fromIlo.other.name, 'srv01');

  const fromServer = describeFor(B, [ROW])[0];
  assert.equal(fromServer.label, 'is managed by');
  assert.equal(fromServer.outward, false);
  assert.equal(fromServer.other.name, 'srv01-ilo');

  // One row, two readings. That is the point: two rows would be two
  // chances to disagree.
  assert.equal(fromIlo.id, fromServer.id);
});

test('a relation the code no longer knows is shown, not dropped', () => {
  // Somebody recorded it. Losing it because a list changed would be the
  // worst possible way to handle a vocabulary change.
  const odd = describeFor(A, [{ ...ROW, relation: 'cools' }])[0];
  assert.equal(odd.label, 'cools');
  assert.equal(odd.other.name, 'srv01');
});

test('links group by the word they read with', () => {
  const rows = [
    ROW,
    { ...ROW, id: 'rel-2', relation: 'powers', fromAssetId: 'ups', fromAssetName: 'UPS 1', toAssetId: A },
    { ...ROW, id: 'rel-3', toAssetId: 'srv02', toAssetName: 'srv02' },
  ];
  const groups = groupByLabel(describeFor(A, rows));
  assert.deepEqual(groups.map((g) => g.label), ['is powered by', 'manages']);
  assert.equal(groups.find((g) => g.label === 'manages').rows.length, 2);
});

test('the other end is named even when only one side was loaded', () => {
  // A row whose far asset has been archived still has an id, and the
  // screen has to render something rather than throwing.
  const bare = describeFor(A, [{ ...ROW, toAssetName: undefined }])[0];
  assert.equal(bare.other.id, B);
  assert.equal(bare.other.name, undefined);
});
