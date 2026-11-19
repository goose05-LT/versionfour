import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';

import { decrypt, encrypt, isEncrypted, isMask, mask, safeEqual, MASK } from '../src/secretbox.js';

const key = randomBytes(32).toString('base64');
const otherKey = randomBytes(32).toString('base64');

describe('encrypt and decrypt', () => {
  it('round trips', () => {
    const packed = encrypt('a halo api key', { key });
    assert.equal(decrypt(packed, { key }), 'a halo api key');
  });

  it('round trips unicode and empty strings', () => {
    assert.equal(decrypt(encrypt('', { key }), { key }), '');
    assert.equal(decrypt(encrypt('wifi: café ☕', { key }), { key }), 'wifi: café ☕');
  });

  it('never produces the same ciphertext twice', () => {
    assert.notEqual(encrypt('same', { key }), encrypt('same', { key }));
  });

  it('does not leak the plaintext into the ciphertext', () => {
    assert.ok(!encrypt('supersecret', { key }).includes('supersecret'));
  });

  it('passes null and undefined through rather than encrypting "null"', () => {
    assert.equal(encrypt(null, { key }), null);
    assert.equal(encrypt(undefined, { key }), null);
    assert.equal(decrypt(null, { key }), null);
    assert.equal(decrypt('', { key }), null);
  });

  it('refuses a ciphertext from another key', () => {
    const packed = encrypt('a halo api key', { key });
    assert.throws(() => decrypt(packed, { key: otherKey }));
  });

  it('refuses a tampered ciphertext, which is what the tag is for', () => {
    const packed = encrypt('a halo api key', { key });
    const parts = packed.split('.');
    const body = Buffer.from(parts[3], 'base64url');
    body[0] = body[0] ^ 0xff;
    parts[3] = body.toString('base64url');
    assert.throws(() => decrypt(parts.join('.'), { key }));
  });

  it('refuses a ciphertext that is not in the format', () => {
    for (const bad of ['nope', 'v1.a.b', 'v2.a.b.c', 'v1.a.b.c.d']) {
      assert.throws(() => decrypt(bad, { key }), /format/, bad);
    }
  });

  it('refuses a key that is not 32 bytes', () => {
    assert.throws(() => encrypt('x', { key: 'short' }), /32 bytes/);
    assert.throws(() => encrypt('x', { key: null }), /32 bytes/);
  });
});

describe('isEncrypted', () => {
  it('recognises its own output', () => {
    assert.equal(isEncrypted(encrypt('x', { key })), true);
  });

  it('does not claim a plain string', () => {
    assert.equal(isEncrypted('plain text'), false);
    assert.equal(isEncrypted(null), false);
    assert.equal(isEncrypted(42), false);
  });
});

describe('masking', () => {
  it('masks a present value and leaves an absent one absent', () => {
    // Absent is not empty: a connector with no key must not look like one
    // whose key is hidden.
    assert.equal(mask('a key'), MASK);
    assert.equal(mask(null), null);
    assert.equal(mask(''), null);
  });

  it('recognises the mask coming back on a write', () => {
    assert.equal(isMask(MASK), true);
    assert.equal(isMask('a real value'), false);
  });
});

describe('safeEqual', () => {
  it('compares equal and unequal values', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(safeEqual(null, null), true);
    assert.equal(safeEqual(null, 'abc'), false);
  });
});
