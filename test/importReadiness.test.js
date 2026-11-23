import assert from 'node:assert/strict';
import test from 'node:test';

import {
  REQUIREMENTS,
  readiness,
  enabledImports,
  describeSetup,
} from '../src/domain/importReadiness.js';

test('turned on and configured are different questions', () => {
  // Off and unconfigured both stop the button, and somebody needs to know
  // which, because the two are fixed on different screens.
  const off = readiness('clients', { enabled: false, filterSaved: true });
  assert.equal(off.canRun, false);
  assert.equal(off.blockedBecause, 'notEnabled');

  const unconfigured = readiness('clients', { enabled: true, filterSaved: false });
  assert.equal(unconfigured.canRun, false);
  assert.equal(unconfigured.blockedBecause, 'notConfigured');

  const ready = readiness('clients', { enabled: true, filterSaved: true });
  assert.equal(ready.canRun, true);
  assert.equal(ready.blockedBecause, null);
});

test('the gate is on the first run only', () => {
  // Having run before is evidence somebody looked. Asking every time is a
  // dialog nobody reads.
  const again = readiness('clients', { enabled: true, filterSaved: false, hasRun: true });
  assert.equal(again.canRun, true);
  assert.equal(again.configured, true);
});

test('what is outstanding says why, not just that', () => {
  const r = readiness('contacts', { enabled: true, filterSaved: false });
  assert.equal(r.outstanding.length, 1);
  assert.match(r.outstanding[0].label, /which of their people/);
  assert.match(r.outstanding[0].why, /29,878/);
});

test('an import with nothing to configure says so out loud', () => {
  // An empty panel looks broken. "Nothing to configure" does not. The
  // agent sync is the only one with no decision of its own: the team map
  // is a decision but an unmapped team changes nobody, so running it
  // early is safe and informative.
  const r = readiness('agents', { enabled: true });
  assert.equal(r.nothingToConfigure, true);
  assert.equal(r.canRun, true);
  assert.deepEqual(REQUIREMENTS.agents, []);
});

test('the three imports that can run away with themselves all need a filter', () => {
  // Clients without a top level is every client Halo ever billed.
  // Contacts without a filter is 29,878 people. Assets without one is
  // 7,939 including 2,996 that are decommissioned.
  for (const key of ['clients', 'contacts', 'assets']) {
    assert.equal(readiness(key, { enabled: true, filterSaved: false }).canRun, false, key);
    assert.equal(readiness(key, { enabled: true, filterSaved: true }).canRun, true, key);
    assert.equal(REQUIREMENTS[key].length, 1, key);
  }
});

test('an unknown import needs nothing rather than throwing', () => {
  const r = readiness('something_later', { enabled: true });
  assert.equal(r.canRun, true);
  assert.equal(r.nothingToConfigure, true);
});

test('never asked is not the same as said no to everything', () => {
  const available = ['clients', 'assets', 'contacts', 'agents'];

  const never = enabledImports(null, available);
  assert.equal(never.asked, false);
  assert.equal(never.chosen, null);
  assert.equal(never.enabled.size, 0);

  const saidNo = enabledImports({}, available);
  assert.equal(saidNo.asked, true);
  assert.equal(saidNo.enabled.size, 0);
  assert.deepEqual(saidNo.chosen, {
    clients: false, assets: false, contacts: false, agents: false,
  });
});

test('only what was chosen is on, and an unknown key is ignored', () => {
  const r = enabledImports(
    { clients: true, assets: true, contacts: false, somethingElse: true },
    ['clients', 'assets', 'contacts', 'agents'],
  );
  assert.deepEqual([...r.enabled].sort(), ['assets', 'clients']);
  assert.equal('somethingElse' in r.chosen, false);
  assert.equal(r.chosen.agents, false);
});

test('the list of available imports can be objects or keys', () => {
  const fromObjects = enabledImports({ clients: true }, [{ key: 'clients' }, { key: 'assets' }]);
  assert.deepEqual([...fromObjects.enabled], ['clients']);
});

test('the sentence at the top distinguishes all three states', () => {
  assert.match(describeSetup({ asked: false, enabled: 0, total: 4 }), /Nobody has said what to import/);
  assert.match(describeSetup({ asked: true, enabled: 0, total: 4 }), /a choice rather than a gap/);
  assert.match(describeSetup({ asked: true, enabled: 3, total: 4 }), /3 of 4 turned on/);
});
