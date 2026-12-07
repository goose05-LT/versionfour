import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import { splitOutClientsWithAPlan } from '../src/domain/agreementApply.js';

// Glyn, 07/12/2026: "leave bourkes." Bourkes Real Estate was the one client
// with a plan typed by a person, MSP Complete, and their Halo agreement said
// Legacy Premium. Rather than special casing one client, the rule itself is
// the fix, because the next hand set plan will not be called Bourkes.

const held = (over = {}) => ({
  clientId: 'bourkes',
  clientName: 'Bourkes Real Estate',
  planId: 'complete',
  planName: 'MSP Complete',
  source: 'manual',
  ...over,
});

describe('what an import may do to a client who already has a plan', () => {
  test('a client on nothing is added', () => {
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'premium', clientIds: ['a', 'b'] }],
      [],
    );
    assert.deepEqual(toAdd, [{ planId: 'premium', clientIds: ['a', 'b'] }]);
    assert.deepEqual(conflicts, []);
  });

  test('a client on a different plan is left alone and reported', () => {
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'premium', clientIds: ['bourkes', 'other'] }],
      [held()],
    );
    assert.deepEqual(toAdd[0].clientIds, ['other'], 'everybody else still goes on');
    assert.equal(conflicts.length, 1);
    assert.deepEqual(conflicts[0], {
      clientId: 'bourkes',
      clientName: 'Bourkes Real Estate',
      onPlanId: 'complete',
      onPlanName: 'MSP Complete',
      onPlanSource: 'manual',
      suggestedPlanId: 'premium',
    });
  });

  test('a client already on the suggested plan is not a conflict', () => {
    // Nothing disagrees, so there is nothing for a person to settle. The
    // bulk add skips them on its own and the screen counts them as already on.
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'complete', clientIds: ['bourkes'] }],
      [held()],
    );
    assert.deepEqual(toAdd[0].clientIds, ['bourkes']);
    assert.deepEqual(conflicts, []);
  });

  test('an imported plan is no more replaceable than a hand set one', () => {
    // Imported beats imported is still two plans on one client, which is the
    // thing nobody can read. The source is carried so the screen can say
    // which kind it was, not so the rule can bend for one of them.
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'premium', clientIds: ['bourkes'] }],
      [held({ source: 'agreement' })],
    );
    assert.deepEqual(toAdd[0].clientIds, []);
    assert.equal(conflicts[0].onPlanSource, 'agreement');
  });

  test('a client who somehow holds two plans conflicts with both', () => {
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'premium', clientIds: ['bourkes'] }],
      [held(), held({ planId: 'core', planName: 'MSP Core' })],
    );
    assert.deepEqual(toAdd[0].clientIds, []);
    assert.equal(conflicts.length, 2, 'both are named, because both are wrong');
  });

  test('ids are compared as text, so a number and its string are one client', () => {
    const { toAdd, conflicts } = splitOutClientsWithAPlan(
      [{ planId: 7, clientIds: [11] }],
      [{ clientId: '11', clientName: 'Eleven', planId: '7', planName: 'Seven' }],
    );
    assert.deepEqual(toAdd[0].clientIds, [11], 'same plan, so no clash');
    assert.deepEqual(conflicts, []);
  });

  test('conflicts come back in a readable order', () => {
    const { conflicts } = splitOutClientsWithAPlan(
      [{ planId: 'premium', clientIds: ['z', 'a'] }],
      [
        held({ clientId: 'z', clientName: 'Zenith' }),
        held({ clientId: 'a', clientName: 'Ashfield' }),
      ],
    );
    assert.deepEqual(conflicts.map((c) => c.clientName), ['Ashfield', 'Zenith']);
  });

  test('nothing in is nothing out', () => {
    assert.deepEqual(splitOutClientsWithAPlan(), { toAdd: [], conflicts: [] });
  });
});
