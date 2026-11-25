// A standard a system can answer. Pure, so no database.
//
// The line these tests exist to hold is the one in applyRule: a
// missing reading is not a rating. Null is less than fifty in every
// language anybody would reach for, and getting that wrong turns the
// whole feature into something that calls clients at risk because
// nobody ran a sync.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  RATINGS,
  SIGNALS,
  applyRule,
  describeRule,
  mergeSuggestions,
  signalFor,
  signalsForSource,
  suggestFromSignals,
  validateRule,
} from '../src/domain/standardSignals.js';

const higher = { satisfactoryAtOrAbove: 50, needsAttentionAtOrAbove: 30 };
const lower = { satisfactoryAtOrBelow: 0, needsAttentionAtOrBelow: 2 };
const yesNo = { whenTrue: 'satisfactory', whenFalse: 'at_risk' };

describe('applyRule, where lower is worse', () => {
  const signal = signalFor('easydmarc', 'dmarcCompliance');

  it('bands a number into the three ratings', () => {
    assert.equal(applyRule(signal, higher, 61), 'satisfactory');
    assert.equal(applyRule(signal, higher, 50), 'satisfactory', 'at the mark counts');
    assert.equal(applyRule(signal, higher, 49), 'needs_attention');
    assert.equal(applyRule(signal, higher, 30), 'needs_attention');
    assert.equal(applyRule(signal, higher, 29), 'at_risk');
    assert.equal(applyRule(signal, higher, 0), 'at_risk');
  });

  it('refuses to turn a missing reading into a rating', () => {
    // The whole design turns on this. null < 50 is true.
    assert.equal(applyRule(signal, higher, null), null);
    assert.equal(applyRule(signal, higher, undefined), null);
    assert.equal(applyRule(signal, higher, ''), null);
  });

  it('refuses a value that is not a number', () => {
    assert.equal(applyRule(signal, higher, 'lots'), null);
  });
});

describe('applyRule, where lower is better', () => {
  const signal = signalFor('huntress', 'agentsWithoutEdr');

  it('bands the other way round', () => {
    assert.equal(applyRule(signal, lower, 0), 'satisfactory');
    assert.equal(applyRule(signal, lower, 1), 'needs_attention');
    assert.equal(applyRule(signal, lower, 2), 'needs_attention');
    assert.equal(applyRule(signal, lower, 3), 'at_risk');
  });

  it('still refuses a missing reading', () => {
    assert.equal(applyRule(signal, lower, null), null);
  });
});

describe('applyRule on a boolean', () => {
  const signal = signalFor('huntress', 'edrActive');

  it('takes the rating each way', () => {
    assert.equal(applyRule(signal, yesNo, true), 'satisfactory');
    assert.equal(applyRule(signal, yesNo, false), 'at_risk');
  });

  it('refuses anything that is not a boolean', () => {
    assert.equal(applyRule(signal, yesNo, null), null);
    assert.equal(applyRule(signal, yesNo, 1), null);
    assert.equal(applyRule(signal, yesNo, 'true'), null);
  });
});

describe('validateRule', () => {
  const number = signalFor('easydmarc', 'dmarcCompliance');
  const boolean = signalFor('huntress', 'edrActive');

  it('accepts a rule that can produce all three ratings', () => {
    assert.equal(validateRule(number, higher), null);
    assert.equal(validateRule(boolean, yesNo), null);
  });

  it('refuses a number rule with no middle band', () => {
    assert.match(validateRule(number, { satisfactoryAtOrAbove: 50 }), /needing attention/);
  });

  it('refuses a rule whose bands make the middle unreachable', () => {
    // Needs attention above satisfactory means every reading is one
    // or the other and nothing is ever in the middle.
    assert.match(
      validateRule(number, { satisfactoryAtOrAbove: 50, needsAttentionAtOrAbove: 70 }),
      /at or below the satisfactory mark/,
    );
    assert.match(
      validateRule(signalFor('huntress', 'agentsWithoutEdr'),
        { satisfactoryAtOrBelow: 5, needsAttentionAtOrBelow: 2 }),
      /at or above the satisfactory mark/,
    );
  });

  it('refuses a number rule that goes both ways at once', () => {
    assert.match(
      validateRule(number, { satisfactoryAtOrAbove: 50, satisfactoryAtOrBelow: 10 }),
      /and not both/,
    );
  });

  it('refuses a boolean rule with a rating that is not one', () => {
    assert.match(validateRule(boolean, { whenTrue: 'fine', whenFalse: 'at_risk' }), /when it is true/);
    assert.match(validateRule(boolean, { whenTrue: 'satisfactory' }), /when it is false/);
  });

  it('refuses nothing at all', () => {
    assert.match(validateRule(number, null), /A rule is needed/);
    assert.match(validateRule(null, higher), /not a signal/);
  });

  it('is what applyRule leans on, so a bad rule rates nothing', () => {
    assert.equal(applyRule(number, { satisfactoryAtOrAbove: 50 }, 90), null);
  });
});

describe('the signals themselves', () => {
  const readings = {
    huntress: {
      products: ['edr', 'sat'],
      satLearnerCount: 25,
      agents: [
        { edrInstalled: true, quiet: false },
        { edrInstalled: false, quiet: false },
        { edrInstalled: true, quiet: true },
      ],
    },
    easydmarc: {
      sendingTotal: 4, rejectCount: 2, quarantineCount: 1, overallCompliance: 92.5,
    },
  };

  it('reads what each one says it reads', () => {
    assert.equal(signalFor('huntress', 'edrActive').read(readings), true);
    assert.equal(signalFor('huntress', 'agentsWithoutEdr').read(readings), 1);
    assert.equal(signalFor('huntress', 'quietAgents').read(readings), 1);
    assert.equal(signalFor('huntress', 'satLearners').read(readings), 25);
    assert.equal(signalFor('easydmarc', 'sendingDomainsNotEnforced').read(readings), 1);
    assert.equal(signalFor('easydmarc', 'dmarcCompliance').read(readings), 92.5);
    assert.equal(signalFor('easydmarc', 'allSendingEnforced').read(readings), false);
  });

  it('reads nothing as null, not as zero or false', () => {
    for (const signal of SIGNALS) {
      assert.equal(signal.read({}), null, signal.key);
    }
  });

  it('does not call a client with no sending domains fully enforced', () => {
    // Vacuous truth is still a lie on a client page.
    const none = { easydmarc: { sendingTotal: 0, rejectCount: 0, quarantineCount: 0 } };
    assert.equal(signalFor('easydmarc', 'allSendingEnforced').read(none), null);
  });

  it('says what it is and how to read it', () => {
    for (const signal of SIGNALS) {
      assert.equal(typeof signal.name, 'string', signal.key);
      assert.equal(typeof signal.about, 'string', signal.key);
      assert.ok(['number', 'boolean'].includes(signal.type), signal.key);
      assert.equal(signalFor(signal.source, signal.key), signal);
    }
    assert.ok(signalsForSource('huntress').length > 0);
    assert.equal(signalsForSource('nothing').length, 0);
  });

  it('offers nothing for a system that is not built', () => {
    // A signal nothing stores a reading for would look identical to a
    // broken sync forever.
    assert.equal(signalsForSource('inforcer').length, 0);
  });
});

describe('suggestFromSignals', () => {
  const readings = {
    huntress: { products: ['edr'], agents: [{ edrInstalled: false, quiet: false }] },
  };
  const readAt = { huntress: '25/11/26' };

  it('suggests, and says enough that somebody can check it', () => {
    const out = suggestFromSignals({
      standards: [{ id: 's1', signal: { source: 'huntress', signalKey: 'edrActive', rule: yesNo } }],
      readings,
      readAt,
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].suggestedRating, 'satisfactory');
    assert.match(out[0].suggestedReason, /EDR is running: yes/);
    assert.match(out[0].suggestedReason, /read from Huntress on 25\/11\/26/);
    assert.match(out[0].suggestedReason, /Confirm it/);
  });

  it('freezes how it got there onto the suggestion', () => {
    const out = suggestFromSignals({
      standards: [{ id: 's1', signal: { source: 'huntress', signalKey: 'agentsWithoutEdr', rule: lower } }],
      readings,
      readAt,
    });
    assert.deepEqual(out[0].suggestedSignal, {
      source: 'huntress', signalKey: 'agentsWithoutEdr', value: 1,
      readAt: '25/11/26', rule: lower,
    });
  });

  it('says nothing for a standard with no signal', () => {
    assert.deepEqual(suggestFromSignals({ standards: [{ id: 's1' }], readings }), []);
  });

  it('says nothing when there is no reading, rather than at risk', () => {
    const out = suggestFromSignals({
      standards: [{ id: 's1', signal: { source: 'huntress', signalKey: 'edrActive', rule: yesNo } }],
      readings: {},
    });
    assert.deepEqual(out, []);
  });

  it('says nothing for a signal that no longer exists', () => {
    const out = suggestFromSignals({
      standards: [{ id: 's1', signal: { source: 'huntress', signalKey: 'gone', rule: yesNo } }],
      readings,
    });
    assert.deepEqual(out, []);
  });

  it('survives a reading shaped differently from what the signal expects', () => {
    const out = suggestFromSignals({
      standards: [{ id: 's1', signal: { source: 'huntress', signalKey: 'agentsWithoutEdr', rule: lower } }],
      readings: { huntress: { agents: 'not an array' } },
    });
    assert.deepEqual(out, [], 'no suggestion, and no thrown error');
  });
});

describe('mergeSuggestions', () => {
  const plan = [{ standardId: 's1', suggestedRating: 'satisfactory', suggestedReason: 'on a plan' }];
  const signal = [{ standardId: 's1', suggestedRating: 'at_risk', suggestedReason: 'measured' }];

  it('lets the measurement beat the entitlement', () => {
    // Paying for EDR and Huntress reporting it is off are not the
    // same quality of evidence.
    const out = mergeSuggestions(plan, signal);
    assert.equal(out.length, 1);
    assert.equal(out[0].suggestedRating, 'at_risk');
  });

  it('keeps a plan suggestion nothing measured', () => {
    const out = mergeSuggestions([...plan, { standardId: 's2', suggestedRating: 'satisfactory' }], signal);
    assert.deepEqual(out.map((s) => s.standardId).sort(), ['s1', 's2']);
  });

  it('survives either side being empty', () => {
    assert.equal(mergeSuggestions([], signal).length, 1);
    assert.equal(mergeSuggestions(plan, []).length, 1);
    assert.deepEqual(mergeSuggestions(), []);
  });
});

test('describeRule puts the threshold in words', () => {
  const n = signalFor('easydmarc', 'dmarcCompliance');
  assert.match(describeRule(n, higher), /50% or more is satisfactory/);
  assert.match(describeRule(signalFor('huntress', 'agentsWithoutEdr'), lower), /0 or fewer is satisfactory/);
  assert.match(describeRule(signalFor('huntress', 'edrActive'), yesNo), /true is satisfactory/);
  assert.equal(describeRule(n, { satisfactoryAtOrAbove: 50 }), null, 'a rule that is not usable describes as nothing');
});

test('there are three ratings a rule can produce, and not applicable is not one', () => {
  assert.deepEqual([...RATINGS], ['satisfactory', 'needs_attention', 'at_risk']);
  assert.ok(!RATINGS.includes('not_applicable'));
});
