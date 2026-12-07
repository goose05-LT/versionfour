// What a person writes down, which is only ever the part no system can
// answer.
//
// Glyn, 07/12/2026: "The overall goal is to make this platform auto
// collect as much via plans, mappings, integrations and assessments,
// but, need to still have places to add."
//
// Every rule below exists to keep an absence from reading as an answer.
// Nobody assigned is not "we run it". Nobody raised it is not "they said
// no". Our product and theirs differing is only knowable when both are
// known.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CLIENT_RESPONSES, CLIENT_RESPONSE_KEYS, RESPONSIBILITIES, RESPONSIBILITY_KEYS,
  buildAreas, clientResponseName, offStandard, recordOf, responsibilityName,
  summarise, toldThem, unraisedGap, usingLine,
} from '../src/domain/securityPosture.js';

describe('who runs it', () => {
  it('offers the four answers an MSP actually gives', () => {
    assert.deepEqual(RESPONSIBILITY_KEYS, ['us', 'client', 'third_party', 'shared']);
    assert.ok(RESPONSIBILITIES.every((r) => r.name.length > 3));
  });

  it('has no name for nobody having said', () => {
    // The important one. Null must not quietly become "we run it":
    // believing we operate something nobody has touched is how an MSP
    // finds out at 2am that nobody does.
    assert.equal(responsibilityName(null), null);
    assert.equal(responsibilityName('us'), 'We run it');
    assert.equal(responsibilityName('nonsense'), null);
  });
});

describe('what they actually use', () => {
  it('puts the system record first and the typed note after it', () => {
    assert.equal(
      usingLine({ systemName: 'Huntress Managed EDR', productNote: 'plus Defender P1' }),
      'Huntress Managed EDR, plus Defender P1',
    );
  });

  it('takes either on its own', () => {
    assert.equal(usingLine({ systemName: 'Huntress Managed EDR' }), 'Huntress Managed EDR');
    // Most of what a client brought with them is not in our systems list.
    assert.equal(
      usingLine({ productNote: 'Sophos Central, their own licence' }),
      'Sophos Central, their own licence',
    );
  });

  it('is nothing when nobody has said', () => {
    assert.equal(usingLine(null), null);
    assert.equal(usingLine({}), null);
    assert.equal(usingLine({ productNote: '   ' }), null);
  });
});

describe('a client on something other than our house answer', () => {
  it('is a departure when both are known and they differ', () => {
    assert.equal(offStandard({ defaultSystemId: 's-hunt' }, { systemId: 's-sophos' }), true);
  });

  it('is not a departure when they match', () => {
    assert.equal(offStandard({ defaultSystemId: 's-hunt' }, { systemId: 's-hunt' }), false);
  });

  it('is never a departure when either side is unknown', () => {
    // An unanswered item departs from nothing. Marking it would put a
    // flag on every row of every client nobody has got to yet.
    assert.equal(offStandard({ defaultSystemId: 's-hunt' }, null), false);
    assert.equal(offStandard({ defaultSystemId: 's-hunt' }, { systemId: null }), false);
    assert.equal(offStandard({}, { systemId: 's-sophos' }), false);
  });
});

describe('whether anybody told the client', () => {
  it('says plainly when nobody has', () => {
    assert.deepEqual(toldThem(null), {
      raised: false, response: null, said: 'Nobody has raised this with them.',
    });
  });

  it('separates raised and unanswered from raised and declined', () => {
    // The two facts a dispute turns on, and they are not the same fact.
    const open = toldThem({ raisedOn: '2026-11-14' });
    assert.equal(open.raised, true);
    assert.equal(open.response, null);
    assert.match(open.said, /have not answered/);

    const said = toldThem({
      raisedOn: '2026-11-14', clientResponse: 'declined', clientResponseOn: '2026-11-20',
    });
    assert.equal(said.response, 'declined');
    assert.equal(said.said, 'Raised on 2026-11-14. Declined on 2026-11-20.');
  });

  it('still reads when the response carries no date', () => {
    assert.equal(
      toldThem({ raisedOn: '2026-11-14', clientResponse: 'accepted' }).said,
      'Raised on 2026-11-14. Accepted.',
    );
  });

  it('names the three answers', () => {
    assert.deepEqual(CLIENT_RESPONSE_KEYS, ['considering', 'declined', 'accepted']);
    assert.equal(clientResponseName('declined'), 'Declined');
    assert.equal(clientResponseName(null), null);
    assert.equal(CLIENT_RESPONSES.length, 3);
  });
});

describe('a gap nobody has mentioned to them', () => {
  const missing = { state: 'not_in_place' };
  const partly = { state: 'partial' };

  it('is the one worth a mark: not in place and never raised', () => {
    assert.equal(unraisedGap({}, missing, null), true);
    assert.equal(unraisedGap({}, partly, { note: 'had a look' }), true);
  });

  it('stops being one the moment somebody raises it', () => {
    assert.equal(unraisedGap({}, missing, { raisedOn: '2026-11-14' }), false);
  });

  it('is not a gap at all when it is in place or does not apply', () => {
    assert.equal(unraisedGap({}, { state: 'in_place' }, null), false);
    assert.equal(unraisedGap({}, { state: 'not_applicable' }, null), false);
  });

  it('is not raised against something nobody has assessed', () => {
    // An unassessed item is a different job from an unraised gap, and
    // calling it one would bury the real ones under every blank row.
    assert.equal(unraisedGap({}, { state: 'unknown' }, null), false);
  });
});

describe('the whole record for one item', () => {
  const item = {
    defaultSystemId: 's-hunt',
    defaultSystemName: 'Huntress Managed EDR',
    standardId: 'std-1',
    standardTitle: 'MFA enforced for all users',
    standardWhy: 'An account without a second factor is one phished password away.',
    standardHowToAssess: 'Entra sign-in and authentication methods reports.',
  };
  const evidence = {
    systemId: 's-sophos',
    systemName: 'Sophos Central',
    productNote: 'their own licence',
    responsibility: 'client',
    responsibleNote: 'Dave, their IT contractor',
    coverage: '47 of 52. Five POS terminals excluded.',
    raisedOn: '2026-11-14',
    clientResponse: 'declined',
    clientResponseOn: '2026-11-20',
  };

  const record = recordOf(item, evidence, { state: 'not_in_place' });

  it('gathers what a screen would otherwise ask nine questions for', () => {
    assert.equal(record.using, 'Sophos Central, their own licence');
    assert.equal(record.responsibilityName, 'The client runs it');
    assert.equal(record.responsibleNote, 'Dave, their IT contractor');
    assert.equal(record.coverage, '47 of 52. Five POS terminals excluded.');
  });

  it('notices they are not on our house answer, and names ours', () => {
    assert.equal(record.offStandard, true);
    assert.equal(record.ourSystem, 'Huntress Managed EDR');
  });

  it('reads the standard rather than carrying a copy of it', () => {
    assert.equal(record.standard.title, 'MFA enforced for all users');
    assert.match(record.standard.howToAssess, /Entra sign-in/);
  });

  it('has no standard block at all when no standard is named', () => {
    // Not an empty one. A blank "why" under a heading saying Standard
    // reads as a standard with nothing written in it.
    assert.equal(recordOf({}, null, {}).standard, null);
  });

  it('is not an unraised gap, because somebody raised it', () => {
    assert.equal(record.unraised, false);
    assert.equal(record.told.raised, true);
  });

  it('survives having nothing recorded at all', () => {
    const bare = recordOf({}, null, { state: 'unknown' });
    assert.equal(bare.using, null);
    assert.equal(bare.responsibility, null);
    assert.equal(bare.responsibilityName, null);
    assert.equal(bare.coverage, null);
    assert.equal(bare.told.raised, false);
    assert.equal(bare.offStandard, false);
    assert.equal(bare.unraised, false);
  });
});

describe('the record on the built section', () => {
  const areas = [{ id: 'a1', name: 'Devices and Endpoints' }];
  const items = [
    { id: 'i1', areaId: 'a1', featureId: 'f1', defaultSystemId: 's-hunt', position: 10 },
    { id: 'i2', areaId: 'a1', featureId: 'f2', position: 20 },
  ];
  const entitlements = new Map([
    ['f1', { name: 'Endpoint Protection', included: 'yes', decided: true }],
    ['f2', { name: 'Application Control', included: 'yes', decided: true }],
  ]);
  const built = buildAreas({
    areas,
    items,
    entitlements,
    evidence: new Map([
      ['i1', { state: 'not_in_place', systemId: 's-sophos', systemName: 'Sophos Central' }],
      ['i2', { state: 'not_in_place', raisedOn: '2026-11-14' }],
    ]),
    today: new Date('2026-12-07'),
  });

  it('counts the gaps nobody has raised, apart from the gaps', () => {
    assert.equal(built[0].gaps, 2);
    assert.equal(built[0].unraised, 1, 'only the one nobody mentioned');
  });

  it('counts the clients on something other than our house answer', () => {
    assert.equal(built[0].offStandard, 1);
  });

  it('says the unraised ones in the sentence above the headings', () => {
    assert.match(summarise(built), /1 gap has never been raised with them/);
  });

  it('pluralises that sentence', () => {
    const both = buildAreas({
      areas,
      items,
      entitlements,
      evidence: new Map([
        ['i1', { state: 'not_in_place' }],
        ['i2', { state: 'not_in_place' }],
      ]),
      today: new Date('2026-12-07'),
    });
    assert.match(summarise(both), /2 gaps have never been raised with them/);
  });
});
