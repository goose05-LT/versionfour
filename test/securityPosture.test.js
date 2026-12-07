// The Security section's rules: two sources of truth, five states, and
// the one case the house rules are explicit about.
//
// CLAUDE.md: "Hand-written beats imported, and imported never silently
// overwrites it. If a technician typed something and an import disagrees,
// that raises a conflict for a person to resolve. It does not win by
// being newer."
//
// And: "Absent is not empty." Four of the vendor reading's states mean
// nobody has asked yet, and none of them is evidence that a control is
// missing.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  STATES, STATE_KEYS, answerFor, buildAreas, fromSystem, isGap, nameOf,
  stateName, summarise, unfiled,
} from '../src/domain/securityPosture.js';

const TODAY = new Date('2026-12-07T00:00:00Z');

describe('the five states', () => {
  it('keeps not applicable, not in place and nobody has said apart', () => {
    assert.deepEqual(STATE_KEYS,
      ['in_place', 'partial', 'not_in_place', 'not_applicable', 'unknown']);
    assert.equal(STATES.length, 5);
  });

  it('names the one nobody has answered as nobody having answered', () => {
    assert.equal(stateName('unknown'), 'Nobody has said');
    assert.equal(stateName('not_in_place'), 'Not in place');
    // An unrecognised key is an absence, never a cross.
    assert.equal(stateName('nonsense'), 'Nobody has said');
  });
});

describe('what a vendor reading amounts to', () => {
  it('reads the three states that are answers', () => {
    assert.equal(fromSystem({ state: 'active' }), 'in_place');
    assert.equal(fromSystem({ state: 'partial' }), 'partial');
    assert.equal(fromSystem({ state: 'inactive' }), 'not_in_place');
  });

  it('treats every not-yet-asked state as no answer at all', () => {
    // The whole point. A connector nobody has joined to this client must
    // not put a red chip on their security page.
    for (const state of ['notMapped', 'notJoined', 'notSynced', 'pending']) {
      assert.equal(fromSystem({ state }), null, `${state} is not an answer`);
    }
    assert.equal(fromSystem(null), null);
    assert.equal(fromSystem({}), null);
  });
});

describe('one item, answered', () => {
  it('says nobody has said when neither source has', () => {
    const a = answerFor({ today: TODAY });
    assert.equal(a.state, 'unknown');
    assert.equal(a.from, null);
    assert.equal(a.conflict, false);
  });

  it('takes the system on its own', () => {
    const a = answerFor({ reading: { state: 'active' }, today: TODAY });
    assert.equal(a.state, 'in_place');
    assert.equal(a.from, 'system');
  });

  it('takes the person on their own', () => {
    const a = answerFor({ evidence: { state: 'in_place' }, today: TODAY });
    assert.equal(a.state, 'in_place');
    assert.equal(a.from, 'person');
  });

  it('says both when they agree', () => {
    const a = answerFor({
      reading: { state: 'active' }, evidence: { state: 'in_place' }, today: TODAY,
    });
    assert.equal(a.state, 'in_place');
    assert.equal(a.from, 'both');
    assert.equal(a.conflict, false);
  });

  it('keeps the person and raises a conflict when they disagree', () => {
    // The house rule, exactly. Huntress says it is off; a technician said
    // in November that it is on. The technician's answer stands and the
    // disagreement goes on the screen for somebody to settle.
    const a = answerFor({
      reading: { state: 'inactive' },
      evidence: { state: 'in_place' },
      today: TODAY,
    });
    assert.equal(a.state, 'in_place');
    assert.equal(a.from, 'person');
    assert.equal(a.conflict, true);
    assert.deepEqual(a.disagreement, { system: 'not_in_place', person: 'in_place' });
  });

  it('does not let a not-yet-asked reading count as a disagreement', () => {
    const a = answerFor({
      reading: { state: 'notJoined' }, evidence: { state: 'in_place' }, today: TODAY,
    });
    assert.equal(a.conflict, false);
    assert.equal(a.from, 'person');
  });

  it('ignores an evidence row with a state it does not recognise', () => {
    const a = answerFor({ evidence: { state: 'probably fine' }, today: TODAY });
    assert.equal(a.state, 'unknown');
    assert.equal(a.from, null);
  });
});

describe('a review that has gone by', () => {
  it('marks a person\'s answer stale once its review date has passed', () => {
    const a = answerFor({
      evidence: { state: 'in_place', reviewDue: '2026-10-01' }, today: TODAY,
    });
    assert.equal(a.stale, true);
    assert.equal(a.staleByDays, 67);
  });

  it('leaves it alone before the date', () => {
    const a = answerFor({
      evidence: { state: 'in_place', reviewDue: '2027-06-01' }, today: TODAY,
    });
    assert.equal(a.stale, false);
    assert.equal(a.staleByDays, null);
  });

  it('does not call an answer with no review date stale', () => {
    // No date is not an overdue date. It is nobody having set one, which
    // the screen says in those words instead.
    const a = answerFor({ evidence: { state: 'in_place', reviewDue: null }, today: TODAY });
    assert.equal(a.stale, false);
  });

  it('ignores a review date that is not a date', () => {
    const a = answerFor({
      evidence: { state: 'in_place', reviewDue: 'soon' }, today: TODAY,
    });
    assert.equal(a.stale, false);
  });

  it('never calls a vendor reading stale', () => {
    // A reading's age is the connector's problem and is said by the
    // source line. Only a person's answer has a review date.
    const a = answerFor({ reading: { state: 'active' }, today: TODAY });
    assert.equal(a.stale, false);
  });
});

describe('a gap: they pay for it and it is not there', () => {
  const inPlace = { state: 'in_place' };
  const missing = { state: 'not_in_place' };
  const partly = { state: 'partial' };
  const nobody = { state: 'unknown' };

  it('is a gap only when the plan says yes', () => {
    assert.equal(isGap({ included: 'yes' }, missing), true);
    assert.equal(isGap({ included: 'yes' }, partly), true);
    assert.equal(isGap({ included: 'yes' }, inPlace), false);
  });

  it('is not a gap when they never bought it', () => {
    assert.equal(isGap({ included: 'no' }, missing), false);
    assert.equal(isGap({ included: 'addon' }, missing), false);
    assert.equal(isGap({ included: 'optional' }, missing), false);
  });

  it('is not a gap when nobody has decided the entitlement', () => {
    assert.equal(isGap(null, missing), false);
    assert.equal(isGap({ included: null }, missing), false);
  });

  it('is not a gap when nobody has said whether it is in place', () => {
    // Undecided is not a failure. Calling it one would bury the real
    // gaps under every row nobody has got to yet.
    assert.equal(isGap({ included: 'yes' }, nobody), false);
  });
});

describe('what an item is called', () => {
  it('takes the plan feature\'s name, so the two screens cannot drift', () => {
    assert.equal(nameOf({ featureId: 'f1', name: 'old copy' }, { name: 'Endpoint Protection' }),
      'Endpoint Protection');
  });

  it('uses its own name when it is not a plan feature', () => {
    assert.equal(nameOf({ featureId: null, name: 'Network segmentation' }, null),
      'Network segmentation');
  });

  it('never renders blank', () => {
    assert.equal(nameOf({ featureId: null, name: null }, null), 'Untitled item');
  });
});

describe('the whole section', () => {
  const areas = [
    { id: 'a-dev', key: 'devices', name: 'Devices and Endpoints', position: 30 },
    { id: 'a-net', key: 'network', name: 'Network', position: 40 },
  ];
  const items = [
    { id: 'i1', areaId: 'a-dev', featureId: 'f-edr', position: 10 },
    { id: 'i2', areaId: 'a-dev', featureId: 'f-appctl', position: 20 },
    { id: 'i3', areaId: 'a-net', featureId: null, name: 'Network segmentation', position: 10 },
  ];
  const entitlements = new Map([
    ['f-edr', { name: 'Endpoint Protection', included: 'yes' }],
    ['f-appctl', { name: 'Application Control', included: 'addon' }],
  ]);
  const readings = new Map([
    ['f-edr', { state: 'inactive' }],
    ['f-appctl', { state: 'notJoined' }],
  ]);
  const evidence = new Map([
    ['i3', { state: 'in_place', note: 'VLANs split', reviewDue: '2027-05-01' }],
  ]);

  const built = buildAreas({ areas, items, entitlements, readings, evidence, today: TODAY });

  it('puts every item under its heading, in order', () => {
    assert.deepEqual(built.map((a) => a.name), ['Devices and Endpoints', 'Network']);
    assert.deepEqual(built[0].items.map((i) => i.name),
      ['Endpoint Protection', 'Application Control']);
  });

  it('names a standalone item from itself and marks it as one', () => {
    const seg = built[1].items[0];
    assert.equal(seg.name, 'Network segmentation');
    assert.equal(seg.standalone, true);
    assert.equal(seg.entitlement, null);
  });

  it('counts the states per heading', () => {
    assert.equal(built[0].counts.not_in_place, 1);
    assert.equal(built[0].counts.unknown, 1);
    assert.equal(built[1].counts.in_place, 1);
  });

  it('flags the one they pay for and do not have', () => {
    assert.equal(built[0].gaps, 1);
    assert.equal(built[0].items[0].gap, true);
    // An add-on nobody took up is not a gap, even unanswered.
    assert.equal(built[0].items[1].gap, false);
  });

  it('keeps an item whose heading was deleted out of the headings rather than inventing one', () => {
    const orphan = buildAreas({
      areas, items: [...items, { id: 'i9', areaId: 'gone', name: 'Orphan' }], today: TODAY,
    });
    assert.equal(orphan.flatMap((a) => a.items).find((i) => i.id === 'i9'), undefined);
  });

  it('says an empty heading is empty rather than leaving it out', () => {
    const emptyAreas = buildAreas({ areas, items: [], today: TODAY });
    assert.equal(emptyAreas.length, 2);
    assert.equal(emptyAreas[0].empty, true);
    assert.equal(emptyAreas[0].total, 0);
  });

  it('takes plain objects as well as Maps', () => {
    const same = buildAreas({
      areas,
      items,
      entitlements: Object.fromEntries(entitlements),
      readings: Object.fromEntries(readings),
      evidence: Object.fromEntries(evidence),
      today: TODAY,
    });
    assert.equal(same[0].items[0].name, 'Endpoint Protection');
    assert.equal(same[0].gaps, 1);
  });
});

describe('plan features nobody filed under a heading', () => {
  it('lists them rather than dropping them', () => {
    // A security control missing from the security screen is the worst
    // thing this section can do, so an unfiled feature is named.
    const left = unfiled(
      [{ featureId: 'f1', name: 'Endpoint Protection' }, { featureId: 'f2', name: 'New thing' }],
      [{ id: 'i1', featureId: 'f1', areaId: 'a' }],
    );
    assert.deepEqual(left, [{ featureId: 'f2', name: 'New thing' }]);
  });

  it('is empty when everything is filed', () => {
    assert.deepEqual(unfiled([{ id: 'f1', name: 'One' }], [{ featureId: 'f1' }]), []);
  });

  it('does not count a standalone item as filing anything', () => {
    assert.equal(unfiled([{ id: 'f1', name: 'One' }], [{ featureId: null, name: 'x' }]).length, 1);
  });
});

describe('the sentence above the headings', () => {
  const area = (items) => [{ id: 'a', name: 'A', items }];
  const item = (state, over = {}) => ({
    answer: { state, conflict: false, stale: false, ...(over.answer ?? {}) },
    gap: over.gap ?? false,
  });

  it('says nothing is listed when nothing is', () => {
    assert.equal(summarise([]), 'Nothing is listed under any heading yet.');
    assert.equal(summarise(area([])), 'Nothing is listed under any heading yet.');
  });

  it('leads with the absence when nothing has been assessed at all', () => {
    // Not "0 in place". On a client nobody has looked at, the honest
    // headline is that nobody has looked.
    assert.equal(summarise(area([item('unknown'), item('unknown')])),
      'Nobody has said anything about any of the 2 items here.');
  });

  it('counts each state when they are mixed', () => {
    const said = summarise(area([item('in_place'), item('not_in_place'), item('unknown')]));
    assert.match(said, /1 in place/);
    assert.match(said, /1 not in place/);
    assert.match(said, /1 nobody has said/);
  });

  it('calls out what they pay for and do not have', () => {
    const said = summarise(area([item('not_in_place', { gap: true })]));
    assert.match(said, /1 thing they pay for is not in place/);
  });

  it('says when a person and a system disagree', () => {
    const said = summarise(area([item('in_place', { answer: { conflict: true } })]));
    assert.match(said, /1 item disagrees with what the systems report/);
  });

  it('says when a review has gone by', () => {
    const said = summarise(area([item('in_place', { answer: { stale: true } })]));
    assert.match(said, /1 is overdue a review/);
  });

  it('pluralises properly', () => {
    const said = summarise(area([
      item('not_in_place', { gap: true }),
      item('partial', { gap: true }),
    ]));
    assert.match(said, /2 things they pay for are not in place/);
  });
});
