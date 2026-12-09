// The client rail's typed sections used to be a constant in public/app.js
// naming asset type keys, and this test kept that list in step with the
// seeds. Since 08/12/2026 they are rows in `client_sections` and the rail
// is drawn from what comes back, so there is nothing in the browser left
// to drift.
//
// What can still drift is the seed itself: SEED_TYPE_SECTIONS names a
// type key on one side and a section key on the other, and neither side
// is checked by anything at run time. Rename a seeded type and the
// section it belonged in quietly ends up empty.
//
// The failure that matters is silent. Domains stops matching anything,
// there is no error, and the honest-looking answer on screen is "no
// domains recorded", which is exactly the lie this product exists to
// avoid.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import {
  SEED_TYPES, SEED_SECTIONS, SEED_TYPE_SECTIONS, SECTION_GROUPS,
} from '../src/domain/assetTypes.js';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('every type a seeded section claims is a real asset type', () => {
  const known = new Set(SEED_TYPES.map((t) => t.key));
  for (const key of Object.keys(SEED_TYPE_SECTIONS)) {
    assert.ok(known.has(key), `a section claims "${key}", which is not a seeded asset type`);
  }
});

test('every section a seeded type names is a real section', () => {
  const known = new Set(SEED_SECTIONS.map((s) => s.key));
  for (const [type, section] of Object.entries(SEED_TYPE_SECTIONS)) {
    assert.ok(known.has(section), `${type} is put in "${section}", which is not a seeded section`);
  }
});

test('no two sections claim the same type', () => {
  // The map makes this true by construction today. The test is here for
  // the day it stops being a map: the same asset appearing under two
  // headings is how a count gets double read.
  const seen = new Set();
  const twice = Object.keys(SEED_TYPE_SECTIONS).filter(
    (key) => (seen.has(key) ? true : (seen.add(key), false)),
  );
  assert.deepEqual(twice, [], `claimed by more than one section: ${twice.join(', ')}`);
});

test('the sections Glyn asked for are all seeded', () => {
  // Written out so that removing one is a decision rather than an edit
  // nobody notices. Certificates joined them on 08/12/2026.
  const names = new Set(SEED_SECTIONS.map((s) => s.name));
  for (const name of [
    'Domains', 'Certificates', 'Internet', 'VPN', 'Voice', 'Backups',
    'Client applications', 'SaaS applications',
  ]) {
    assert.ok(names.has(name), `the ${name} section has gone`);
  }
});

test('every seeded section sits under a heading that exists', () => {
  for (const section of SEED_SECTIONS) {
    assert.ok(SECTION_GROUPS.includes(section.group),
      `${section.name} is under "${section.group}", which is not a group that holds assets`);
  }
});

test('the type keys those sections need are still seeded', () => {
  const known = new Set(SEED_TYPES.map((t) => t.key));
  for (const key of [
    'domain', 'website', 'ssl_certificate', 'internet_isp', 'vpn',
    'voice_information', 'ip_phone', 'sim_card',
    'backup_information', 'client_application', 'saas_product',
  ]) {
    assert.ok(known.has(key), `${key} is no longer a seeded asset type`);
  }
});

test('the rail builds its typed sections from the server, not from a list', () => {
  // The point of the change. A hardcoded section list in the browser is
  // a second copy of a decision that belongs to the tenant, and a second
  // copy is a copy that goes stale.
  assert.ok(!app.includes('const CLIENT_SECTIONS = ['),
    'CLIENT_SECTIONS is back: the rail has a hardcoded section list again');
  assert.ok(app.includes('function typeSections('),
    'typeSections has gone: the rail no longer builds its sections from the asset types');
});
