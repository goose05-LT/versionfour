// Where one client stands against every standard process.
//
// Glyn, 07/12/2026: "Processes on the other hand, should be something
// that shows client level override and our processing standards. Or
// maybe it would be exceptions. I dont know."
//
// It is exceptions, and it is the same shape documents already use.
// The screen used to list only what had been adopted for a client,
// which answers "what is set up here" and never answers "what do we
// not do here". A standard nobody adopted left no mark at all, so an
// absence looked exactly like an oversight, and neither was visible.
//
// The other thing this file pins down is a chip that was lying. The
// client page read `${process.divergence} differences`, and
// divergence is an object, so it is always truthy and always renders
// as "[object Object] differences", on a process with no differences
// as readily as on one with nine.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  STANDINGS, STANDING_KEYS, standingsFor, describeStandings,
} from '../src/domain/processInheritance.js';

const templates = [
  { id: 't-onboard', name: 'Onboarding a user', category: 'People', stepCount: 6 },
  { id: 't-offboard', name: 'Offboarding a user', category: 'People', stepCount: 5 },
  { id: 't-backup', name: 'Restoring from backup', category: 'Infrastructure', stepCount: 8 },
];

const identical = { identical: true, changes: 0 };
const departs = { identical: false, changes: 3 };

const adopted = [
  {
    id: 'cp1', templateId: 't-onboard', templateName: 'Onboarding a user',
    displayName: 'Onboarding a user', category: 'People', clientOnly: false,
    stepCount: 6, divergence: identical, divergenceText: 'Follows the Lindentech standard exactly.',
  },
  {
    id: 'cp2', templateId: 't-offboard', templateName: 'Offboarding a user',
    displayName: 'Offboarding a user', category: 'People', clientOnly: false,
    stepCount: 7, divergence: departs, divergenceText: '2 steps done differently, 1 extra',
  },
  {
    id: 'cp3', templateId: null, templateName: null,
    displayName: 'Quarterly cable audit', category: 'client only', clientOnly: true,
    stepCount: 4, divergence: identical, divergenceText: 'Follows the Lindentech standard exactly.',
  },
];

describe('the standings themselves', () => {
  it('are four, in the order a client page cares about them', () => {
    assert.deepEqual(STANDING_KEYS, ['changed', 'clientOnly', 'follows', 'notAdopted']);
    assert.ok(STANDINGS.every((s) => typeof s.name === 'string' && s.name.length > 1));
  });
});

describe('a client measured against every standard', () => {
  const rows = standingsFor(templates, adopted);

  it('lists the standards nobody adopted as well as the ones they did', () => {
    assert.equal(rows.length, 4, 'three adopted plus the one standard nobody set up');
    const backup = rows.find((r) => r.templateId === 't-backup');
    assert.equal(backup.standing, 'notAdopted');
  });

  it('gives a standard nobody adopted no client process to open', () => {
    // The row is a statement, not a link. Something that looks
    // clickable and is not is worse than something that does not.
    assert.equal(rows.find((r) => r.templateId === 't-backup').id, null);
  });

  it('does not call an unadopted standard "followed exactly"', () => {
    // Nothing was adopted, so there is nothing to differ from, and
    // saying it follows the standard would be a claim that we do it.
    const backup = rows.find((r) => r.templateId === 't-backup');
    assert.equal(backup.divergenceText, 'Not adopted for this client.');
    assert.equal(backup.changes, 0);
  });

  it('separates following the standard from departing from it', () => {
    assert.equal(rows.find((r) => r.id === 'cp1').standing, 'follows');
    assert.equal(rows.find((r) => r.id === 'cp2').standing, 'changed');
  });

  it('calls a process the standard does not have its own thing', () => {
    // Not a departure. Nobody wrote a standard for it, so it cannot
    // be measured against one.
    assert.equal(rows.find((r) => r.id === 'cp3').standing, 'clientOnly');
  });

  it('puts the number of differences where the screen can read it', () => {
    // The bug this replaces: divergence is an object, so a template
    // literal of it reads "[object Object]" and a truthiness check on
    // it is true for a process with no differences at all.
    assert.equal(rows.find((r) => r.id === 'cp2').changes, 3);
    assert.equal(rows.find((r) => r.id === 'cp1').changes, 0,
      'a process that follows the standard must count zero, not be truthy');
  });

  it('orders them: different first, then ours alone, then ordinary, then not done', () => {
    assert.deepEqual(rows.map((r) => r.standing),
      ['changed', 'clientOnly', 'follows', 'notAdopted']);
  });
});

describe('the sentence above the list', () => {
  it('says so plainly when a client follows everything', () => {
    const rows = standingsFor(templates, templates.map((t, i) => ({
      id: `cp${i}`, templateId: t.id, displayName: t.name, clientOnly: false,
      divergence: identical, divergenceText: 'Follows the Lindentech standard exactly.',
    })));
    assert.equal(describeStandings(rows), 'Follows all 3 standard processes.');
  });

  it('counts each kind when they are mixed', () => {
    const said = describeStandings(standingsFor(templates, adopted));
    assert.match(said, /follows 1/i);
    assert.match(said, /1 done differently/);
    assert.match(said, /1 only here/);
    assert.match(said, /1 not done here/);
  });

  it('says there are no standards rather than counting four zeroes', () => {
    assert.equal(describeStandings([]), 'There are no standard processes yet.');
  });
});

describe('what it does with nothing', () => {
  it('no standards and no adoptions', () => {
    assert.deepEqual(standingsFor(), []);
  });

  it('standards with nothing adopted', () => {
    const rows = standingsFor(templates, []);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.standing === 'notAdopted'));
  });

  it('a client process pointing at a standard that no longer exists', () => {
    // An unpublished or deleted template. The client's copy is real
    // and still has to be listed, or the work somebody did on it
    // vanishes from the screen without being deleted.
    const rows = standingsFor([], [adopted[1]]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].standing, 'changed');
  });
});
