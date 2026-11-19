import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  generatePassword,
  hashPassword,
  passwordProblems,
  verifyPassword,
} from '../src/auth/password.js';

// The real cost parameters are deliberately slow, which is the point of
// them. The tests use a cheap N except where the default is what is under
// test.
const CHEAP = { N: 1024 };

describe('hashPassword and verifyPassword', () => {
  it('verifies the password it hashed', async () => {
    const stored = await hashPassword('correct horse battery staple', CHEAP);
    assert.equal(await verifyPassword('correct horse battery staple', stored), true);
  });

  it('refuses the wrong password', async () => {
    const stored = await hashPassword('correct horse battery staple', CHEAP);
    assert.equal(await verifyPassword('Correct horse battery staple', stored), false);
    assert.equal(await verifyPassword('', stored), false);
  });

  it('salts, so the same password hashes differently each time', async () => {
    const a = await hashPassword('same password', CHEAP);
    const b = await hashPassword('same password', CHEAP);
    assert.notEqual(a, b);
    assert.equal(await verifyPassword('same password', b), true);
  });

  it('writes down its own parameters so they can be raised later', async () => {
    const stored = await hashPassword('a password', CHEAP);
    const parts = stored.split('$');
    assert.equal(parts[0], 'scrypt');
    assert.equal(parts[1], '1024');
    assert.equal(parts.length, 7);
  });

  it('verifies a hash made at the default cost', async () => {
    const stored = await hashPassword('a password at full cost');
    assert.equal(await verifyPassword('a password at full cost', stored), true);
  });

  it('does not leak the password into the hash', async () => {
    const stored = await hashPassword('supersecret', CHEAP);
    assert.ok(!stored.includes('supersecret'));
  });

  it('refuses an empty password rather than hashing one', async () => {
    await assert.rejects(() => hashPassword('', CHEAP), /non empty/);
    await assert.rejects(() => hashPassword(null, CHEAP), /non empty/);
  });

  it('returns false rather than throwing on a stored value it cannot read', async () => {
    for (const bad of ['', 'not-a-hash', 'scrypt$x$8$1$32$aa$bb', 'bcrypt$1$2$3$4$5$6', null, 42]) {
      assert.equal(await verifyPassword('anything', bad), false, String(bad));
    }
  });
});

describe('passwordProblems', () => {
  it('accepts a reasonable break-glass password', () => {
    assert.deepEqual(passwordProblems('a long enough passphrase 42'), []);
  });

  it('refuses a short one', () => {
    assert.match(passwordProblems('short').join(), /at least 14/);
  });

  it('refuses letters alone', () => {
    assert.match(passwordProblems('abcdefghijklmnop').join(), /letters alone/);
  });

  it('refuses an absurdly long one', () => {
    assert.match(passwordProblems('a1'.repeat(200)).join(), /256 characters or fewer/);
  });

  it('refuses something that is not a string', () => {
    assert.ok(passwordProblems(null).length > 0);
  });
});

describe('generatePassword', () => {
  it('generates something that passes its own rules', () => {
    assert.deepEqual(passwordProblems(generatePassword()), []);
  });

  it('does not repeat', () => {
    assert.notEqual(generatePassword(), generatePassword());
  });
});
