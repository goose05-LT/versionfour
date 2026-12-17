// Which screens an account can open.
//
// The browser decides what to draw from two lists in public/app.js:
// SCREENS, which says what permission each screen belongs to, and the
// `needs` on each admin section. Neither is loadable here, because
// app.js is a browser module that reaches for `document` on the way in.
// So this reads the file, which is the same file the browser reads, and
// checks the two lists against the catalogue the server gates on.
//
// What it is for: a screen added without a line in SCREENS is drawn for
// nobody and routable by anybody, and both of those are silent. This is
// the test that makes it loud.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as permissions from '../src/domain/permissions.js';
import { TYPES } from '../src/stores/searchStore.js';

const APP = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const INDEX = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const SEARCH = readFileSync(new URL('../src/search/routes.js', import.meta.url), 'utf8');

function block(source, opener, closer) {
  const start = source.indexOf(opener);
  assert.notEqual(start, -1, `could not find ${opener}`);
  const end = source.indexOf(closer, start);
  assert.notEqual(end, -1, `could not find the end of ${opener}`);
  return source.slice(start, end);
}

// The VIEWS array, which is every section the app can show.
const views = block(APP, 'const VIEWS = [', '];')
  .match(/'([a-z]+)'/g).map((part) => part.replaceAll("'", ''));

// SCREENS, as key and permission or null.
const screens = new Map();
for (const line of block(APP, 'const SCREENS = Object.freeze({', '});').split('\n')) {
  const match = line.match(/^\s{2}([a-z]+):\s*(null|'([a-z:-]+)')\s*,/);
  if (match) screens.set(match[1], match[3] ?? null);
}

describe('every screen says what it needs', () => {
  test('the two lists found something', () => {
    assert.ok(views.length > 10, `only found ${views.length} views`);
    assert.ok(screens.size > 10, `only found ${screens.size} screens`);
  });

  // The one that catches the next screen somebody adds.
  test('every view is in SCREENS', () => {
    const missing = views.filter((view) => !screens.has(view));
    assert.deepEqual(missing, [],
      'these views are drawn but nothing says who may open them');
  });

  test('SCREENS names no view that does not exist', () => {
    const extra = [...screens.keys()].filter((key) => !views.includes(key));
    assert.deepEqual(extra, []);
  });

  test('every screen names a permission that exists', () => {
    for (const [view, needed] of screens) {
      if (needed === null || needed === 'the-admin-section') continue;
      assert.ok(permissions.isPermission(needed),
        `${view} asks for ${needed}, which is not a permission`);
    }
  });

  // A screen gated on something other than view is a screen somebody
  // can change but not look at, which is the shape the server already
  // refuses when a level is saved.
  test('a screen is gated on seeing it', () => {
    for (const [view, needed] of screens) {
      if (needed === null || needed === 'the-admin-section') continue;
      assert.ok(needed.endsWith(':view'), `${view} is gated on ${needed}`);
    }
  });

  test('every nav link is a screen', () => {
    const inNav = [...INDEX.matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]);
    assert.ok(inNav.length >= 9, `only found ${inNav.length} nav links`);
    for (const view of inNav) {
      assert.ok(screens.has(view), `the ${view} link opens a screen nothing gates`);
    }
  });
});

describe('the admin rail', () => {
  const sections = [...block(APP, 'const ADMIN_SECTIONS = [', '\n];')
    .matchAll(/\{ key: '([a-z]+)'[^}]*?needs: '([a-z:]+)'/g)]
    .map((m) => ({ key: m[1], needs: m[2] }));

  test('found them all', () => {
    assert.equal(sections.length, 9, 'a section without a needs is a section nothing gates');
  });

  test('each names a permission that exists', () => {
    for (const section of sections) {
      assert.ok(permissions.isPermission(section.needs),
        `${section.key} asks for ${section.needs}`);
    }
  });
});

describe('search is gated by kind of record, not only by client', () => {
  const mapped = [...block(SEARCH, 'const SEARCH_PERMISSION = Object.freeze({', '});')
    .matchAll(/([a-z]+): '([a-z:]+)'/g)]
    .map((m) => ({ type: m[1], needs: m[2] }));

  // The hole this closes: the search route was signed-in only, so an
  // account holding nothing but plans could read every client's
  // documents, assets and networks through the one box that searches
  // all of them. A type added to the store without a line here would
  // reopen it.
  test('every searchable type has a permission', () => {
    const covered = mapped.map((row) => row.type);
    assert.deepEqual([...TYPES].sort(), [...covered].sort());
  });

  test('each is a real view permission', () => {
    for (const row of mapped) {
      assert.ok(permissions.isPermission(row.needs), `${row.type} asks for ${row.needs}`);
      assert.ok(row.needs.endsWith(':view'));
    }
  });

  test('the browser hides the box on the same five', () => {
    const drawn = [...block(APP, 'const SEARCHABLE = Object.freeze([', ']);')
      .matchAll(/'([a-z:]+)'/g)].map((m) => m[1]);
    assert.deepEqual(drawn.sort(), mapped.map((row) => row.needs).sort(),
      'the box is drawn on a different list from the one the route checks');
  });
});
