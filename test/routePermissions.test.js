// Every route says what it needs, and this is what holds us to it.
//
// A permission model is only as good as its worst gap, and the gap is
// never the route somebody thought about. It is the one added at the end
// of a long afternoon with no guard on it at all, which then reads to a
// reviewer exactly like a route that was deliberately left open.
//
// So: walk the router stack the application actually built, and insist
// that every route carries a declaration. can() for a permission,
// signedIn() for a route open to anybody with an account, anyone() for
// the handful that have to work before there is an account. Nothing may
// be silent.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { createApp } from '../src/server.js';
import * as permissions from '../src/domain/permissions.js';

// Express keeps a route's middleware in the order it was given, so the
// declaration is whichever handler carries the marker can() put on it.
function declarationOf(route) {
  for (const handler of route.stack) {
    if (handler.handle?.permission) return handler.handle.permission;
  }
  return null;
}

function everyRoute() {
  const app = createApp({ tenant: { id: 'test', name: 'Test' } });
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        found.push({
          path: layer.route.path ?? '',
          methods: Object.keys(layer.route.methods ?? {}).filter((m) => m !== '_all'),
          declaration: declarationOf(layer.route),
        });
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack);
      }
    }
  };
  walk((app.router ?? app._router).stack);
  return found;
}

function name(route) {
  return `${route.methods.join('/').toUpperCase()} ${route.path}`;
}

describe('every route declares what it needs', () => {
  const routes = everyRoute();

  it('found the routes at all', () => {
    // If this ever drops to nothing, the rest of the file passes happily
    // while testing nothing, which is the one failure a coverage test
    // must not have.
    assert.ok(routes.length > 200, `only found ${routes.length} routes`);
  });

  it('leaves none of them silent', () => {
    const silent = routes.filter((r) => r.declaration === null).map(name);
    assert.deepEqual(silent, [], `${silent.length} route(s) with no permission on them`);
  });

  it('names only permissions that exist', () => {
    const wrong = routes
      .filter((r) => r.declaration && !['OPEN', 'PUBLIC'].includes(r.declaration))
      .filter((r) => !permissions.isPermission(r.declaration))
      .map((r) => `${name(r)} wants ${r.declaration}`);
    assert.deepEqual(wrong, []);
  });

  it('leaves no permission in the catalogue gating nothing', () => {
    // The other direction, and the one that keeps the administrator
    // screen honest. A tick nobody checks is worse than a missing tick:
    // the first is a promise the reader cannot test, the second is a gap
    // somebody runs into and reports in a minute.
    const used = new Set(routes.map((r) => r.declaration));
    assert.deepEqual(permissions.ALL.filter((key) => !used.has(key)), []);
  });

  it('opens only sign in and the shell to somebody with no account', () => {
    // Listed rather than counted, because the useful failure is not
    // "there are eight now", it is which one is new.
    const open = routes.filter((r) => r.declaration === 'PUBLIC').map((r) => r.path);
    assert.deepEqual(open.slice().sort().map(String), [
      '/callback',
      '/healthz',
      '/me',
      '/password',
      '/signin',
      '/signout',
      '/totp',
      // The single page app itself, which draws the sign in screen.
      String(/^(?!\/api\/).*/),
    ].sort());
  });
});

describe('nobody is locked out and nobody is let in', () => {
  it('seeds a Member with exactly what a Member could already do', () => {
    // The promise this whole change rests on. The migration's list and
    // the application's list are two copies of one decision, one in SQL
    // because a migration has to stand on its own, so they are compared
    // here rather than trusted.
    const sql = readFileSync(
      new URL('../migrations/065_access_levels.sql', import.meta.url), 'utf8',
    );
    const seeded = [...sql.matchAll(/\('([a-z]+:[a-z]+)'\)/g)].map((m) => m[1]);
    assert.deepEqual(seeded.slice().sort(), [...permissions.MEMBER_SEED].sort());
  });

  it('gives a Member no way to set anything up', () => {
    // The fifth verb exists because defining an asset type and writing
    // an asset were the same permission. If one of those ever creeps
    // back into the seed, this says so.
    const setup = permissions.MEMBER_SEED.filter((key) => key.endsWith(':setup'));
    assert.deepEqual(setup, []);
  });

  it('gives a Member nothing at all under people or integrations', () => {
    // connector_credentials is the highest value row set in the system.
    // One Ninja key reads every organisation.
    const sensitive = permissions.MEMBER_SEED
      .filter((key) => key.startsWith('people:') || key.startsWith('integrations:'));
    assert.deepEqual(sensitive, []);
  });

  it('never grants a verb on an area it cannot see', () => {
    assert.deepEqual(permissions.problems(permissions.MEMBER_SEED), []);
  });
});
