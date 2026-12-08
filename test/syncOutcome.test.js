// Whether a sync run that did not throw actually worked.
//
// Written after finding the EasyDMARC nightly sync reporting `ok` for
// three days while reading nothing at all:
//
//   { organisations: 2, groups: 17, joined: 12, read: 0, failed: 12 }
//
// Catching a per-client failure properly, counting it and carrying on is
// the right thing for an import to do. The wrapper then finished the run
// with a hardcoded 'ok', so handling errors well was what made them
// invisible.

import assert from 'node:assert/strict';
import test from 'node:test';

import { failureCount, outcomeOf, partOfItFailed } from '../src/domain/syncOutcome.js';

test('the run that started this: nothing read, everything failed', () => {
  const detail = { organisations: 2, groups: 17, joined: 12, read: 0, failed: 12, missing: 0 };
  assert.equal(outcomeOf(detail), 'partial');
  assert.equal(failureCount(detail), 12);
});

test('a run with nothing wrong is still ok', () => {
  assert.equal(outcomeOf({ read: 12, failed: 0, missing: 0 }), 'ok');
  assert.equal(outcomeOf({ created: 4, updated: 9 }), 'ok');
});

test('one failure out of twelve is partial, not a disaster and not fine', () => {
  assert.equal(outcomeOf({ read: 11, failed: 1 }), 'partial');
});

test('an import with no detail at all is not read as broken', () => {
  // Several imports return nothing useful. Treating an absent count as a
  // failure would paint every one of them red for ever.
  assert.equal(outcomeOf(null), 'ok');
  assert.equal(outcomeOf(undefined), 'ok');
  assert.equal(outcomeOf({}), 'ok');
  assert.equal(outcomeOf('nonsense'), 'ok');
});

test('a count that is not a number is not a failure', () => {
  assert.equal(failureCount({ failed: null }), 0);
  assert.equal(failureCount({ failed: 'lots' }), 0);
  assert.equal(failureCount({ failed: -3 }), 0);
});

test('missing does not count by default, because it means two things', () => {
  // For EasyDMARC `missing` is a client whose domain group has gone,
  // which is a read that did not happen. For the asset import it is an
  // asset Halo no longer returns, which is a finding and not a fault.
  // A rule that counted both would cry wolf on every asset sync, and a
  // count nobody believes is worse than no count.
  assert.equal(outcomeOf({ created: 3, updated: 20, missing: 40 }), 'ok');
});

test('an import that means something else by it says so', () => {
  const easydmarc = (detail) => (detail?.failed ?? 0) + (detail?.missing ?? 0);
  assert.equal(outcomeOf({ read: 10, failed: 0, missing: 2 }, easydmarc), 'partial');
  assert.equal(outcomeOf({ read: 12, failed: 0, missing: 0 }, easydmarc), 'ok');
});

test('partOfItFailed is the same question, asked as a boolean', () => {
  assert.equal(partOfItFailed({ failed: 1 }), true);
  assert.equal(partOfItFailed({ failed: 0 }), false);
});

test('the word is the one the audit log already uses', () => {
  // The service writes 'partial' to the audit log and the run row said
  // 'ok'. Two records of one run, disagreeing, and the run history is
  // the one somebody looks at.
  assert.equal(outcomeOf({ failed: 1 }), 'partial');
});
