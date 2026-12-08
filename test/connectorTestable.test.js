// Which connectors can be tested from the Settings screen.
//
// This exists because of a bug that reached production and sat there. The
// test-connection route read:
//
//   if (req.params.provider !== 'halo') return res.status(404)
//
// so Huntress, EasyDMARC and Synergy Wholesale all drew a Test connection
// button that answered `{"error":"not found"}`. Glyn, 08/12/2026, pressing
// it against a freshly pasted Synergy key: "still saying not found". He
// then went and re-checked the key, the reseller ID and the IP whitelist,
// none of which was wrong.
//
// The rule is now one thing in one place, so these assert it against the
// catalogue the screen itself draws from. A connector added to the
// catalogue as available and not wired to a factory fails here rather than
// on the day somebody presses the button.

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import { CATALOGUE } from '../src/connectors/index.js';
import { testableConnector, testableProviders } from '../src/connectors/connectorTestService.js';

describe('which connectors can be tested', () => {
  test('every available connector in the catalogue can be', () => {
    const available = CATALOGUE.filter((entry) => entry.available).map((e) => e.provider);
    assert.ok(available.length > 1, 'there is more than one, which was the whole bug');
    for (const provider of available) {
      assert.ok(testableConnector(provider), `${provider} draws the button, so it must answer it`);
    }
    assert.deepEqual(testableProviders().sort(), available.sort());
  });

  test('Synergy Wholesale is one of them', () => {
    // Named rather than left to the loop above, because this is the one
    // that was reported broken.
    assert.deepEqual(testableConnector('synergy'), {
      kind: 'registrar', provider: 'synergy', label: 'Synergy Wholesale',
    });
  });

  test('a connector carries the kind its credentials are filed under', () => {
    // Testing under the wrong kind would write the result onto another
    // connector's row, and one connector would vouch for another.
    for (const provider of testableProviders()) {
      const entry = CATALOGUE.find((e) => e.provider === provider);
      assert.equal(testableConnector(provider).kind, entry.kind, provider);
    }
  });

  test('a connector that is not built yet is still nothing to test', () => {
    // Honestly a 404 this time: NinjaRMM has no client written.
    assert.equal(testableConnector('ninja'), null);
    assert.equal(testableConnector('meraki'), null);
  });

  test('a provider nobody has heard of is nothing to test', () => {
    assert.equal(testableConnector('notaprovider'), null);
    assert.equal(testableConnector(''), null);
    assert.equal(testableConnector(undefined), null);
  });
});
