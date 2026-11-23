// The client rail's typed sections name asset type keys, and those keys
// live in src/domain/assetTypes.js. The browser has no bundler, so it
// cannot import them: the two lists are kept in step by this test rather
// than by somebody remembering.
//
// The failure it exists for is silent. Rename a seed key, and Domains
// stops matching anything. There is no error, no empty-state difference
// a reader would notice, and the honest-looking answer on screen is
// "no domains recorded", which is exactly the lie this product is for
// avoiding.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { SEED_TYPES } from '../src/domain/assetTypes.js';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

// The CLIENT_GROUPS block, so a types: [] somewhere else in the file is
// not mistaken for a section.
function clientGroupsSource() {
  const start = app.indexOf('const CLIENT_GROUPS = [');
  assert.notEqual(start, -1, 'CLIENT_GROUPS has been renamed or removed');
  const end = app.indexOf('const CLIENT_SECTIONS', start);
  assert.notEqual(end, -1, 'CLIENT_SECTIONS has been renamed or removed');
  return app.slice(start, end);
}

function typeKeysInRail() {
  const keys = [];
  for (const match of clientGroupsSource().matchAll(/types:\s*\[([^\]]*)\]/g)) {
    for (const raw of match[1].split(',')) {
      const key = raw.trim().replace(/^['"]|['"]$/g, '');
      if (key) keys.push(key);
    }
  }
  return keys;
}

test('every type the client rail filters on is a real asset type', () => {
  const known = new Set(SEED_TYPES.map((t) => t.key));
  const used = typeKeysInRail();

  assert.ok(used.length >= 8, `expected the typed sections, found ${used.length} keys`);
  for (const key of used) {
    assert.ok(known.has(key), `the client rail filters on "${key}", which is not a seeded asset type`);
  }
});

test('no two sections claim the same type', () => {
  // Overlap is not wrong in principle, but it is always worth being
  // deliberate about: the same asset appearing under two headings is how
  // a count gets double read.
  const used = typeKeysInRail();
  const seen = new Set();
  const twice = used.filter((key) => (seen.has(key) ? true : (seen.add(key), false)));
  assert.deepEqual(twice, [], `claimed by more than one section: ${twice.join(', ')}`);
});

test('the sections Glyn asked for are all present', () => {
  // Domains, Backups, Voice, Internet, VPN, and the two application
  // sections. Written out so that removing one is a decision rather than
  // an edit nobody notices.
  const source = clientGroupsSource();
  for (const name of [
    'Domains', 'Internet', 'VPN', 'Voice', 'Backups',
    'Client applications', 'SaaS applications',
  ]) {
    assert.ok(source.includes(`'${name}'`), `the ${name} section has gone`);
  }
});

test('the type keys those sections need are still seeded', () => {
  const known = new Set(SEED_TYPES.map((t) => t.key));
  for (const key of [
    'domain', 'website', 'internet_isp', 'vpn',
    'voice_information', 'ip_phone', 'sim_card',
    'backup_information', 'client_application', 'saas_product',
  ]) {
    assert.ok(known.has(key), `${key} is no longer a seeded asset type`);
  }
});
