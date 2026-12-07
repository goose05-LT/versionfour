// Turning six counters into a list somebody can work down.
//
// The rules that matter here are about scope and about not burying the
// real work: the legacy plans are not this list's business, a blank
// cell is not a cross, and an inclusion with half its text written is a
// different job from one with none.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  JOBS, JOB_KEYS, duplicates, missingOutOfScope, summarise, undecided,
  unexplained, unfiled, worklist,
} from '../public/planWork.js';

// A matrix shaped the way the server sends one.
function matrix({
  plans = [{ id: 'p1', name: 'MSP Core' }, { id: 'p2', name: 'MSP Complete' }],
  rows = [],
  unfiledCount = 0,
  planGroupName = null,
} = {}) {
  return {
    plans,
    planGroupName,
    unfiledCount,
    groups: [{ name: 'Managed Services', rows }],
  };
}

const row = (name, { cells = [], explained = true, hasOutOfScope = true, id = name } = {}) => ({
  featureId: id,
  name,
  cells,
  described: { explained, hasOutOfScope },
});

const decided = (planId) => ({ planId, decided: true, included: 'yes' });
const blank = (planId) => ({ planId, decided: false, included: null });

describe('the jobs it knows about', () => {
  it('puts the faults before the decisions and the writing last', () => {
    assert.deepEqual(JOB_KEYS, [
      'duplicate', 'unfiled', 'undecided', 'unexplained', 'no_out_of_scope',
    ]);
  });

  it('says why each one matters, because a list of labels is a nag', () => {
    assert.ok(JOBS.every((job) => job.why.length > 30));
  });
});

describe('inclusions listed twice', () => {
  it('finds two rows with one name', () => {
    const found = duplicates(matrix({
      rows: [row('Proactive IT Maintenance', { id: 'a' }),
        row('Patch Management'),
        row('Proactive IT Maintenance', { id: 'b' })],
    }));
    assert.equal(found.length, 1);
    assert.equal(found[0].count, 2);
    assert.deepEqual(found[0].featureIds, ['a', 'b']);
  });

  it('reads the name a person reads, not the one the database stores', () => {
    // Same row to everybody except a case-sensitive comparison.
    const found = duplicates(matrix({
      rows: [row('After-Hours Support', { id: 'a' }), row(' after-hours support ', { id: 'b' })],
    }));
    assert.equal(found.length, 1);
  });

  it('finds nothing in a clean grid', () => {
    assert.deepEqual(duplicates(matrix({ rows: [row('A'), row('B')] })), []);
  });
});

describe('cells nobody has decided', () => {
  it('gathers them by inclusion, not one job per cell', () => {
    // "DMARC, on both" is one job. Two jobs sharing a name is a list
    // nobody finishes.
    const found = undecided(matrix({
      rows: [row('DMARC', { cells: [blank('p1'), blank('p2')] })],
    }));
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].plans, ['MSP Core', 'MSP Complete']);
    assert.equal(found[0].all, true);
  });

  it('names the plans when it is only some of them', () => {
    const found = undecided(matrix({
      rows: [row('DMARC', { cells: [decided('p1'), blank('p2')] })],
    }));
    assert.deepEqual(found[0].plans, ['MSP Complete']);
    assert.equal(found[0].all, false);
  });

  it('ignores plans that are not on this grid', () => {
    // The whole reason this list exists. The legacy plans hold 148 of
    // the 151 undecided cells; counting them while somebody is looking
    // at the current plans would bury the three that are real.
    const found = undecided(matrix({
      rows: [row('DMARC', { cells: [decided('p1'), decided('p2'), blank('legacy-1')] })],
    }));
    assert.deepEqual(found, []);
  });

  it('leaves a fully decided inclusion out', () => {
    assert.deepEqual(
      undecided(matrix({ rows: [row('A', { cells: [decided('p1'), decided('p2')] })] })),
      [],
    );
  });
});

describe('what is written down', () => {
  it('separates nothing written from half written', () => {
    const m = matrix({
      rows: [
        row('Nothing', { explained: false, hasOutOfScope: false }),
        row('Half', { explained: true, hasOutOfScope: false }),
        row('Both', { explained: true, hasOutOfScope: true }),
      ],
    });
    assert.deepEqual(unexplained(m).map((r) => r.name), ['Nothing']);
    assert.deepEqual(missingOutOfScope(m).map((r) => r.name), ['Half']);
  });

  it('does not count an unexplained row twice', () => {
    // It has no out-of-scope half either, but telling somebody to write
    // the second half of something they have not started is noise.
    const m = matrix({ rows: [row('Nothing', { explained: false, hasOutOfScope: false })] });
    assert.equal(missingOutOfScope(m).length, 0);
  });
});

describe('not filed into a plan group', () => {
  it('reports the count the server sends', () => {
    assert.deepEqual(unfiled(matrix({ unfiledCount: 1 })), [{ count: 1 }]);
  });

  it('is nothing when every inclusion is filed', () => {
    assert.deepEqual(unfiled(matrix({ unfiledCount: 0 })), []);
    assert.deepEqual(unfiled(matrix()), []);
  });
});

describe('the whole list', () => {
  const m = matrix({
    planGroupName: 'Current plans',
    unfiledCount: 1,
    rows: [
      row('Proactive IT Maintenance', { id: 'a', cells: [decided('p1'), decided('p2')] }),
      row('Proactive IT Maintenance', { id: 'b', cells: [decided('p1'), decided('p2')] }),
      row('DMARC', { cells: [blank('p1'), blank('p2')] }),
      row('Patch Management', {
        explained: false, hasOutOfScope: false, cells: [decided('p1'), decided('p2')],
      }),
      row('Endpoint & Device Management', {
        hasOutOfScope: false, cells: [decided('p1'), decided('p2')],
      }),
    ],
  });

  it('is in the order somebody would do it, faults first', () => {
    assert.deepEqual(worklist(m).map((job) => job.key), [
      'duplicate', 'unfiled', 'undecided', 'unexplained', 'no_out_of_scope',
    ]);
  });

  it('leaves out the kinds with nothing in them', () => {
    const clean = matrix({ rows: [row('A', { cells: [decided('p1'), decided('p2')] })] });
    assert.deepEqual(worklist(clean), []);
  });

  it('says the scope out loud, because the number means nothing without it', () => {
    const said = summarise(m);
    assert.match(said, /5 things need doing on current plans/);
    assert.match(said, /5 kinds/);
  });

  it('says so plainly when there is nothing left', () => {
    const clean = matrix({
      planGroupName: 'Current plans',
      rows: [row('A', { cells: [decided('p1'), decided('p2')] })],
    });
    assert.match(summarise(clean), /^Nothing is outstanding on current plans\./);
  });

  it('says every plan when no group is chosen', () => {
    assert.match(summarise(matrix()), /across every plan/);
  });

  it('survives a matrix with nothing in it', () => {
    assert.deepEqual(worklist({}), []);
    assert.match(summarise({}), /Nothing is outstanding/);
  });
});
