import assert from 'node:assert/strict';
import test from 'node:test';

import { describeClientIntegrations } from '../src/domain/clientIntegrations.js';

const CATALOGUE = [
  { kind: 'psa', provider: 'halo', label: 'HaloPSA', category: 'PSA', available: true },
  { kind: 'rmm', provider: 'ninja', label: 'NinjaRMM', category: 'RMM', available: false },
  { kind: 'network', provider: 'unifi', label: 'Unifi', category: 'Network', available: false },
];

function row(result, provider) {
  return result.rows.find((r) => r.provider === provider);
}

test('joined, set up but not joined, not set up and not built are four facts', () => {
  const joined = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: 84, haloUrl: 'https://x.halopsa.com/customers?&clientid=84' },
  });
  assert.equal(row(joined, 'halo').state, 'mapped');

  const credentialsOnly = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: null },
  });
  assert.equal(row(credentialsOnly, 'halo').state, 'connectedNotMapped');

  const nothing = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [],
    client: { haloId: 84 },
  });
  assert.equal(row(nothing, 'halo').state, 'notConnected');

  // Ninja is in the catalogue and nothing reads from it. That is not the
  // same as nobody having set it up, and the screen must not say it is.
  assert.equal(row(nothing, 'ninja').state, 'notBuilt');
});

test('an integration nobody is joined to reports no sync date', () => {
  // A date here would read as "this came in then", and nothing came in.
  const r = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: null, lastSyncedAt: '2026-11-19T13:17:53Z' },
  });
  assert.equal(row(r, 'halo').lastSyncedAt, null);
  assert.equal(row(r, 'halo').url, null);
});

test('credentials that exist but are switched off are not a connection', () => {
  const r = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: false }],
    client: { haloId: 84 },
  });
  assert.equal(row(r, 'halo').state, 'notConnected');
});

test('the external id comes through as a string, including zero', () => {
  // Halo writes 0 into id fields that mean "not set", but a client id of 0
  // is not something this function gets to decide about: it reports what
  // it was handed rather than quietly dropping a falsy value.
  const r = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: 0 },
  });
  assert.equal(row(r, 'halo').state, 'mapped');
  assert.equal(row(r, 'halo').externalId, '0');
});

test('joined first, then what somebody can fix, then what they cannot', () => {
  const r = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: 84 },
  });
  assert.deepEqual(r.rows.map((x) => x.provider), ['halo', 'ninja', 'unifi']);
  assert.equal(r.active, 1);
  assert.equal(r.anyActive, true);
});

test('nothing joined says so rather than reading as empty', () => {
  const r = describeClientIntegrations({
    catalogue: CATALOGUE, configured: [], client: {},
  });
  assert.equal(r.active, 0);
  assert.equal(r.anyActive, false);
  // Every row still carries a sentence, because a list of names with no
  // explanation is the thing that makes somebody guess.
  for (const one of r.rows) assert.ok(one.detail.length > 20, one.provider);
});

// Our own company is the one client whose Halo join is typed rather than
// matched, and the two sentences the other clients get are wrong about it
// in both directions.
test('any client can be joined to Halo, and only Halo', () => {
  // Glyn, 26/11/2026: "someone might add a client manually and link
  // later when they move to HaloPSA." So this is not a feature of our
  // own company. What differs for us is the sentence, not the button.
  const us = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { isSelf: true, haloId: null },
  });
  const halo = row(us, 'halo');
  assert.equal(halo.linkable, true);
  assert.match(halo.detail, /nobody has said which Halo client is us/);
  // One system. Nothing else grows a button, because nothing else has
  // a join on `clients` to write to.
  assert.equal(row(us, 'ninja').linkable, false);

  const them = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { haloId: null },
  });
  assert.equal(row(them, 'halo').linkable, true);
  // And an ordinary client gets the ordinary sentence, not ours.
  assert.match(row(them, 'halo').detail, /not joined to anything in it/);
});

test('a button that cannot work is worse than no button', () => {
  // Nobody has given VersionFour Halo credentials, so there is nothing
  // to search and nothing to confirm an id against.
  const us = describeClientIntegrations({
    catalogue: CATALOGUE, configured: [], client: { isSelf: true, haloId: null },
  });
  assert.equal(row(us, 'halo').linkable, false);
  assert.equal(row(us, 'halo').state, 'notConnected');
});

test('linked to us says what the link does and does not bring', () => {
  const us = describeClientIntegrations({
    catalogue: CATALOGUE,
    configured: [{ kind: 'psa', provider: 'halo', enabled: true }],
    client: { isSelf: true, haloId: 12, haloUrl: 'https://x.halopsa.com/customers?&clientid=12' },
  });
  const halo = row(us, 'halo');
  assert.equal(halo.state, 'mapped');
  assert.equal(halo.externalId, '12');
  // The distinction the whole design rests on: what hangs off the record
  // is pulled, the record itself is ours.
  assert.match(halo.detail, /Sites, people and assets are pulled/);
  assert.match(halo.detail, /no sync changes them/);
});
