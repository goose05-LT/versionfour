// RFC 4226 HOTP and RFC 6238 TOTP. Pure: deterministic given a secret and a
// time, no database and no network, so the drift window can be tested rather
// than hoped at.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Secret is not valid base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateSecret(bytes = 20) {
  return base32Encode(randomBytes(bytes));
}

function counterBuffer(counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  return buf;
}

export function hotp(secret, counter, { digits = 6, algorithm = 'sha1' } = {}) {
  const key = Buffer.isBuffer(secret) ? secret : base32Decode(secret);
  const digest = createHmac(algorithm, key).update(counterBuffer(counter)).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function counterAt(nowMs, step = 30) {
  return Math.floor(nowMs / 1000 / step);
}

export function totp(secret, { now = Date.now(), step = 30, digits = 6, algorithm = 'sha1' } = {}) {
  return hotp(secret, counterAt(now, step), { digits, algorithm });
}

// A one step window either side absorbs clock drift between a phone and
// Azure without widening the guess space more than it has to.
export function verifyTotp(secret, code, { now = Date.now(), step = 30, digits = 6, window = 1, algorithm = 'sha1' } = {}) {
  const candidate = String(code ?? '').replace(/\s+/g, '');
  if (candidate.length !== digits || !/^[0-9]+$/.test(candidate)) return false;
  const centre = counterAt(now, step);
  let matched = false;
  // Every candidate is checked, so a match early does not return sooner than
  // a match late.
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = hotp(secret, centre + offset, { digits, algorithm });
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length === b.length && timingSafeEqual(a, b)) matched = true;
  }
  return matched;
}

// otpauth:// URI for an authenticator app. Label and issuer are percent
// encoded because both contain spaces in practice.
export function provisioningUri({ secret, account, issuer = 'VersionFour', digits = 6, step = 30 }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(step),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
