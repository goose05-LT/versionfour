import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  base32Decode,
  base32Encode,
  counterAt,
  generateSecret,
  hotp,
  provisioningUri,
  totp,
  verifyTotp,
} from '../src/domain/totp.js';

// The RFC test secret, "12345678901234567890" in ASCII.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

describe('base32', () => {
  it('round trips', () => {
    const buffer = Buffer.from('12345678901234567890', 'ascii');
    assert.equal(base32Decode(base32Encode(buffer)).toString('ascii'), '12345678901234567890');
  });

  it('matches the known encoding of the RFC secret', () => {
    assert.equal(RFC_SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('ignores padding, spaces and case', () => {
    const expected = base32Decode('GEZDGNBVGY3TQOJQ').toString('hex');
    assert.equal(base32Decode('gezd gnbv gy3t qojq==').toString('hex'), expected);
  });

  it('refuses a character outside the alphabet', () => {
    assert.throws(() => base32Decode('GEZD1NBV'), /not valid base32/);
  });
});

describe('hotp, RFC 4226 appendix D', () => {
  const expected = [
    '755224', '287082', '359152', '969429', '338314',
    '254676', '287922', '162583', '399871', '520489',
  ];
  for (const [counter, code] of expected.entries()) {
    it(`counter ${counter} gives ${code}`, () => {
      assert.equal(hotp(RFC_SECRET, counter), code);
    });
  }
});

describe('totp, RFC 6238 appendix B', () => {
  // The published vectors are eight digits, SHA1.
  const vectors = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  for (const [seconds, code] of vectors) {
    it(`at ${seconds}s gives ${code}`, () => {
      assert.equal(totp(RFC_SECRET, { now: seconds * 1000, digits: 8 }), code);
    });
  }

  it('counts 30 second steps from the epoch', () => {
    assert.equal(counterAt(0), 0);
    assert.equal(counterAt(29_999), 0);
    assert.equal(counterAt(30_000), 1);
    assert.equal(counterAt(59_000 + 1_000), 2);
  });
});

describe('verifyTotp', () => {
  const now = 1_700_000_000_000;

  it('accepts the current code', () => {
    assert.equal(verifyTotp(RFC_SECRET, totp(RFC_SECRET, { now }), { now }), true);
  });

  it('accepts one step of drift either way', () => {
    const before = totp(RFC_SECRET, { now: now - 30_000 });
    const after = totp(RFC_SECRET, { now: now + 30_000 });
    assert.equal(verifyTotp(RFC_SECRET, before, { now }), true);
    assert.equal(verifyTotp(RFC_SECRET, after, { now }), true);
  });

  it('refuses two steps of drift', () => {
    const stale = totp(RFC_SECRET, { now: now - 90_000 });
    assert.equal(verifyTotp(RFC_SECRET, stale, { now }), false);
  });

  it('refuses a code that is not six digits', () => {
    assert.equal(verifyTotp(RFC_SECRET, '12345', { now }), false);
    assert.equal(verifyTotp(RFC_SECRET, '1234567', { now }), false);
    assert.equal(verifyTotp(RFC_SECRET, 'abcdef', { now }), false);
    assert.equal(verifyTotp(RFC_SECRET, '', { now }), false);
    assert.equal(verifyTotp(RFC_SECRET, null, { now }), false);
  });

  it('tolerates spaces, which is how people paste them', () => {
    const code = totp(RFC_SECRET, { now });
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
    assert.equal(verifyTotp(RFC_SECRET, spaced, { now }), true);
  });

  it('refuses a code from a different secret', () => {
    const other = generateSecret();
    assert.equal(verifyTotp(RFC_SECRET, totp(other, { now }), { now }), false);
  });
});

describe('provisioningUri', () => {
  it('names the issuer and the account', () => {
    const uri = provisioningUri({ secret: RFC_SECRET, account: 'glyn@example.com' });
    assert.ok(uri.startsWith('otpauth://totp/VersionFour%3Aglyn%40example.com?'));
    assert.ok(uri.includes(`secret=${RFC_SECRET}`));
    assert.ok(uri.includes('issuer=VersionFour'));
    assert.ok(uri.includes('period=30'));
  });
});

describe('generateSecret', () => {
  it('gives a decodable secret of the requested length', () => {
    const secret = generateSecret(20);
    assert.equal(base32Decode(secret).length, 20);
  });

  it('does not repeat', () => {
    assert.notEqual(generateSecret(), generateSecret());
  });
});
