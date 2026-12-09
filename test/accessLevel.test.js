// Two things were both called a role. This is the line between them.
//
// Glyn, 09/12/2026: "there are roles that relate to what people hold
// versus the versionfour role, which might need to be a different name.
// Right now it is member or Administrator."
//
// The thing worth testing is not that a column was renamed. It is that
// the guard reads the access level and nothing else: a person who holds
// every role in the business is still a Member until somebody says
// otherwise, and an Administrator who holds none still gets in. Those
// two are the ways a rename like this goes wrong, and both of them are
// silent in production.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { requireAdmin, requireAuth } from '../src/auth/guards.js';

function run(guard, user) {
  const req = {
    user,
    path: '/api/admin/thing',
    audit: async () => {},
  };
  const result = { status: null, body: null, passed: false };
  const res = {
    status(code) { result.status = code; return res; },
    json(body) { result.body = body; return res; },
  };
  guard(req, res, () => { result.passed = true; });
  return result;
}

describe('what an account may do here', () => {
  it('lets an administrator through', () => {
    const out = run(requireAdmin, { id: 'u1', accessLevel: 'admin' });
    assert.equal(out.passed, true);
  });

  it('turns a member away as if the route did not exist', () => {
    // Hiding is not access control, and neither is a 403 that confirms
    // the administrator surface is there to be found.
    const out = run(requireAdmin, { id: 'u1', accessLevel: 'member' });
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('does not let the roles somebody holds stand in for it', () => {
    // The whole point of the split. Documentation Reviewer is a job, and
    // a job is not a permission, however senior it sounds.
    const out = run(requireAdmin, {
      id: 'u1',
      accessLevel: 'member',
      roles: [{ name: 'Documentation Reviewer' }, { name: 'Security Lead' }],
    });
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('lets an administrator in who holds no role at all', () => {
    const out = run(requireAdmin, { id: 'u1', accessLevel: 'admin', roles: [] });
    assert.equal(out.passed, true);
  });

  it('refuses an account whose level is missing rather than assuming one', () => {
    // A rename that leaves one read behind gives undefined here. Failing
    // closed means that shows up as nobody being able to administer
    // anything, which somebody notices in a minute, rather than as
    // everybody being able to, which nobody notices at all.
    const out = run(requireAdmin, { id: 'u1' });
    assert.equal(out.passed, false);
    assert.equal(out.status, 404);
  });

  it('still says not signed in when there is no user', () => {
    const out = run(requireAdmin, null);
    assert.equal(out.status, 401);
    assert.equal(run(requireAuth, null).status, 401);
  });
});
