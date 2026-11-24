// The field type list exists twice: once in src/domain/assetFields.js,
// which decides what is accepted, and once in public/app.js, which draws
// the dropdown. The browser has no bundler and cannot import the first.
//
// The failure this guards against is quiet and infuriating. Add a type
// to the domain and forget the browser, and it simply cannot be chosen.
// Add it to the browser and forget the domain, and choosing it fails the
// save with "that is not a field type", which reads as a bug in the form.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { FIELD_TYPES } from '../src/domain/assetFields.js';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

function browserTypeKeys() {
  const start = app.indexOf('const ASSET_FIELD_TYPES = [');
  assert.notEqual(start, -1, 'ASSET_FIELD_TYPES has been renamed or removed');
  const end = app.indexOf('];', start);
  const block = app.slice(start, end);
  return [...block.matchAll(/key:\s*'([a-z]+)'/g)].map((m) => m[1]);
}

test('the browser offers exactly the field types the server accepts', () => {
  assert.deepEqual(browserTypeKeys(), FIELD_TYPES.map((t) => t.key));
});

test('the asset kinds the browser offers are the ones the seed uses', async () => {
  const { SEED_TYPES, KINDS } = await import('../src/domain/assetTypes.js');
  const start = app.indexOf('const ASSET_KINDS = [');
  assert.notEqual(start, -1, 'ASSET_KINDS has been renamed or removed');
  const block = app.slice(start, app.indexOf('];', start));
  const offered = [...block.matchAll(/\['([a-z]+)',/g)].map((m) => m[1]);

  assert.deepEqual(offered, [...KINDS]);
  // And every kind actually in use is offerable, or a type somebody
  // edits would silently change kind on save.
  for (const kind of new Set(SEED_TYPES.map((t) => t.kind))) {
    assert.ok(offered.includes(kind), `${kind} cannot be chosen in the browser`);
  }
});
