// Two things were both called a role. This is the line between them, and
// what each access level now actually decides.
//
// Glyn, 09/12/2026: "there are roles that relate to what people hold
// versus the versionfour role, which might need to be a different name."
//
// The thing worth testing is not that a column was renamed. It is that
// the guard reads the access level and nothing else: somebody holding
// every role in the business is still on their level, and an
// administrator holding none still gets in. Those are the ways this goes
// wrong, and both of them are silent in production.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { can, signedIn, anyone, holds, requireAuth } from '../src/auth/guards.js';
import * as permissions from '../src/domain/permissions.js';

function run(guard, user) {
  const req = { user, path: '/api/admin/thing', audit: async () => {} };
  const result = { status: null, body: null, passed: false };
  const res = {
    status(code) { result.status = code; return res; },
    json(body) { result.body = body; return res; },
  };
  guard(req, res, () => { result.passed = true; });
  return result;
}

const admin = { id: 'u1', accessLevel: 'admin', permissions: [] };
const member = { id: 'u2', accessLevel: 'member', permissions: [...permissions.MEMBER_SEED] };

describe('what an account may do here', () => {
  it('lets an administrator through on anything, holding no rows at all', () => {
    // The administrator level stores nothing and means everything. If
    // this ever starts reading stored permissions, every area added
    // after today is silently off for the people whose job is to turn
    // it on.
    for (const key of permissions.ALL) {
      assert.equal(run(can(key), admin).passed, true, key);
    }
  });

  it('lets a Member do what a Member could already do', () => {
    assert.equal(run(can('documents:edit'), member).passed, true);
    assert.equal(run(can('clients:view'), member).passed, true);
  });

  it('turns a Member away as if the route did not exist', () => {
    // Hiding is not access control, and neither is a 403 that confirms
    // the administrator surface is there to be found.
    const out = run(can('integrations:edit'), member);
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('does not let the roles somebody holds stand in for a permission', () => {
    // The whole point of the split. Documentation Reviewer is a job, and
    // a job is not a permission, however senior it sounds.
    const out = run(can('people:add'), {
      ...member,
      roles: [{ name: 'Documentation Reviewer' }, { name: 'Security Lead' }],
    });
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('refuses an account whose permissions are missing rather than assuming', () => {
    // A level that was deleted, or a read that was not updated, gives
    // undefined here. Failing closed means that shows up as somebody
    // unable to do their job, which is reported in a minute, rather than
    // as everybody able to do anything, which is reported never.
    const out = run(can('documents:view'), { id: 'u3', accessLevel: 'ghost' });
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('still says not signed in when there is no user', () => {
    assert.equal(run(can('documents:view'), null).status, 401);
    assert.equal(run(requireAuth, null).status, 401);
    assert.equal(run(signedIn(), null).status, 401);
  });

  it('lets anybody at the routes that exist before an account does', () => {
    assert.equal(run(anyone(), null).passed, true);
  });

  it('refuses to build a guard for a permission that does not exist', () => {
    // At import, not at request time: a typo would otherwise be a route
    // nobody can reach, found by a technician at 2am rather than by the
    // process that starts the app.
    assert.throws(() => can('documents:approve'), /no such permission/);
    assert.throws(() => can('clients'), /no such permission/);
  });

  it('answers the same question the same way away from a request', () => {
    // The screen and the route have to agree, so they ask one function.
    assert.equal(holds(admin, 'integrations:edit'), true);
    assert.equal(holds(member, 'integrations:edit'), false);
    assert.equal(holds(member, 'documents:edit'), true);
    assert.equal(holds(null, 'documents:view'), false);
    assert.equal(holds(admin, 'documents:approve'), false);
  });
});
