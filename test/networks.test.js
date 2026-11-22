import assert from 'node:assert/strict';
import test from 'node:test';

import {
  KINDS,
  parseCidr,
  validate,
  conflicts,
  groupBySite,
  describe,
  coverage,
} from '../src/domain/networks.js';

const NOW = new Date('2026-11-22T10:00:00Z');

test('a subnet is parsed, and a rubbish one is refused rather than guessed', () => {
  const parsed = parseCidr('10.0.1.0/24');
  assert.equal(parsed.cidr, '10.0.1.0/24');
  assert.equal(parsed.last - parsed.first, 255);

  for (const rubbish of ['10.0.1.0', '10.0.1.0/33', '300.0.1.0/24', 'ten dot oh', null]) {
    assert.equal(parseCidr(rubbish), null);
  }
});

// Somebody types the gateway rather than the network. Both are kept: the one
// they wrote, so the screen is not silently correcting a person, and the one
// it means, so the overlap check works.
test('a host address inside a subnet is recognised as that subnet', () => {
  const parsed = parseCidr('10.0.1.37/24');
  assert.equal(parsed.cidr, '10.0.1.0/24');
  assert.equal(parsed.asWritten, '10.0.1.37/24');
  assert.equal(parsed.masked, true);
});

test('a network needs a name and a sensible VLAN id', () => {
  assert.throws(() => validate({ name: '  ' }), /needs a name/);
  assert.throws(() => validate({ name: 'Voice', vlanId: 0 }), /between 1 and 4094/);
  assert.throws(() => validate({ name: 'Voice', vlanId: 5000 }), /between 1 and 4094/);
  assert.throws(() => validate({ name: 'Voice', vlanId: 'ten' }), /between 1 and 4094/);
  assert.equal(validate({ name: 'Voice', vlanId: 20 }), true);
});

test('an empty VLAN id is allowed, because not knowing it is a fact', () => {
  assert.equal(validate({ name: 'Guest', vlanId: '' }), true);
  assert.equal(validate({ name: 'Guest', vlanId: null }), true);
});

test('each kind asks for what it cannot be without', () => {
  assert.throws(() => validate({ name: 'Guest', kind: 'wifi' }), /needs an SSID/);
  assert.throws(() => validate({ name: 'Data', kind: 'subnet' }), /needs a range/);
  assert.throws(() => validate({ name: 'Data', kind: 'satellite' }), /not a kind/);
  assert.equal(validate({ name: 'Guest', kind: 'wifi', ssid: 'Guest-WiFi' }), true);
});

// There is nowhere in this table for a secret, and somebody will try the
// notes field exactly once.
test('a passphrase in the notes is refused with the reason', () => {
  assert.throws(
    () => validate({ name: 'Guest', kind: 'wifi', ssid: 'G', notes: 'password is hunter2' }),
    /Secrets do not go in here/,
  );
  assert.throws(
    () => validate({ name: 'Guest', kind: 'wifi', ssid: 'G', security: 'WPA2 PSK: hunter2' }),
    /Secrets do not go in here/,
  );
  assert.equal(
    validate({ name: 'Guest', kind: 'wifi', ssid: 'G', security: 'WPA3 Enterprise' }),
    true,
  );
});

// --- conflicts ------------------------------------------------------------------

test('the same VLAN id twice at one site is a documentation error', () => {
  const found = conflicts([
    { id: '1', siteId: 's1', vlanId: 20, name: 'Voice' },
    { id: '2', siteId: 's1', vlanId: 20, name: 'Phones' },
  ]);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'duplicate-vlan');
  assert.deepEqual(found[0].networks, ['1', '2']);
});

test('the same VLAN id at two different sites is normal and is not flagged', () => {
  assert.deepEqual(conflicts([
    { id: '1', siteId: 's1', vlanId: 20 },
    { id: '2', siteId: 's2', vlanId: 20 },
  ]), []);
});

test('overlapping subnets at one site are flagged, and the wording says which', () => {
  const same = conflicts([
    { id: '1', siteId: 's1', cidr: '10.0.1.0/24' },
    { id: '2', siteId: 's1', cidr: '10.0.1.0/24' },
  ]);
  assert.equal(same[0].kind, 'duplicate-subnet');

  const overlap = conflicts([
    { id: '1', siteId: 's1', cidr: '10.0.0.0/16' },
    { id: '2', siteId: 's1', cidr: '10.0.1.0/24' },
  ]);
  assert.equal(overlap[0].kind, 'overlapping-subnet');
});

test('subnets that merely sit next to each other are left alone', () => {
  assert.deepEqual(conflicts([
    { id: '1', siteId: 's1', cidr: '10.0.1.0/24' },
    { id: '2', siteId: 's1', cidr: '10.0.2.0/24' },
  ]), []);
});

test('nothing written down raises nothing, rather than raising everything', () => {
  assert.deepEqual(conflicts([]), []);
  assert.deepEqual(conflicts([{ id: '1', siteId: 's1' }, { id: '2', siteId: 's1' }]), []);
});

// --- shaping ---------------------------------------------------------------------

test('networks that belong to the whole client come first, then the sites', () => {
  const groups = groupBySite([
    { id: '1', siteId: 's2' },
    { id: '2', siteId: null },
    { id: '3', siteId: 's1' },
  ], [{ id: 's1', name: 'Albany' }, { id: 's2', name: 'Head office' }]);

  assert.deepEqual(groups.map((g) => g.siteName), [
    'Across the whole client', 'Albany', 'Head office',
  ]);
});

test('the one line a list shows is built from what is actually known', () => {
  const full = describe({ vlanId: 20, cidr: '10.0.20.0/24', ssid: 'Voice', security: 'WPA3' });
  assert.equal(full.line, 'VLAN 20 · 10.0.20.0/24 · SSID Voice · WPA3');

  const bare = describe({ name: 'Something' });
  assert.equal(bare.line, '');
});

test('a hand written network says so and an unfetched one says what that means', () => {
  assert.equal(describe({ source: 'hand' }, {}, NOW).origin.label, 'Written by hand');
  const pulled = describe({ source: 'unifi', lastFetchedAt: null }, { systemName: 'Unifi' }, NOW);
  assert.match(pulled.origin.detail, /Never fetched/);
});

test('coverage says nothing recorded rather than implying no networks', () => {
  const none = coverage([], NOW);
  assert.equal(none.recorded, false);
  assert.equal(none.total, 0);

  const some = coverage([
    { kind: 'vlan', source: 'hand', vlanId: 20, siteId: 's1' },
    { kind: 'wifi', source: 'hand', siteId: 's1' },
  ], NOW);
  assert.equal(some.recorded, true);
  assert.equal(some.byKind.vlan, 1);
  assert.equal(some.byKind.wifi, 1);
  assert.equal(some.freshness.hand, 2);
});

test('every kind in the list is one the database will accept', () => {
  for (const kind of KINDS) {
    assert.equal(validate({ name: 'x', kind: kind.key, ssid: 'x', cidr: '10.0.0.0/24' }), true);
  }
});
