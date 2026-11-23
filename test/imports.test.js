import assert from 'node:assert/strict';
import test from 'node:test';

import {
  INTEGRATIONS,
  IMPORTS,
  IMPORTS_BY_KEY,
  IMPORTS_BY_KIND,
  importsFor,
  connectorFor,
} from '../src/sync/imports.js';

test('every import names an integration that exists', () => {
  const keys = new Set(INTEGRATIONS.map((i) => i.key));
  for (const row of IMPORTS) {
    assert.ok(keys.has(row.integration), `${row.key} points at ${row.integration}`);
  }
});

test('every import has a runner and a connector to run against', () => {
  for (const row of IMPORTS) {
    assert.equal(typeof row.run, 'function', `${row.key} has no runner`);
    assert.ok(connectorFor(row), `${row.key} has no connector`);
  }
});

test('the kinds and the schedule keys are unique, or two imports share a history', () => {
  assert.equal(new Set(IMPORTS.map((r) => r.kind)).size, IMPORTS.length);
  assert.equal(new Set(IMPORTS.map((r) => r.scheduleKey)).size, IMPORTS.length);
  assert.equal(new Set(IMPORTS.map((r) => r.key)).size, IMPORTS.length);
});

test('the client import keeps the names it has had since migration 006', () => {
  // Renaming either would orphan every run already recorded and the
  // schedule somebody saved in production.
  const clients = IMPORTS_BY_KEY.get('clients');
  assert.equal(clients.kind, 'client_import');
  assert.equal(clients.scheduleKey, 'client_import_schedule');
});

test('every import is reachable by key and by kind', () => {
  for (const row of IMPORTS) {
    assert.equal(IMPORTS_BY_KEY.get(row.key), row);
    assert.equal(IMPORTS_BY_KIND.get(row.kind), row);
  }
});

test('Halo carries four imports and the others carry none yet', () => {
  assert.deepEqual(importsFor('halo').map((r) => r.key), ['clients', 'assets', 'contacts', 'agents']);
  // Not a mistake: the connector seam exists before the import does, and an
  // integration with nothing under it says so rather than being left out.
  assert.deepEqual(importsFor('ninja'), []);
  assert.deepEqual(importsFor('unifi'), []);
});

test('every import says what it reads, because a schedule with no description is a cron job', () => {
  for (const row of IMPORTS) {
    assert.ok(row.reads && row.reads.length > 20, `${row.key} does not say what it reads`);
    assert.ok(row.name && row.name.length > 2, `${row.key} has no name`);
  }
});
