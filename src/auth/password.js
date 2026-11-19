// Break-glass password login. scrypt from node:crypto rather than a
// dependency, in a self describing format so the parameters can be raised
// later without guessing what an old hash used.
//
// Format: scrypt$N$r$p$keylen$salt$hash, salt and hash base64url.

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

const DEFAULTS = { N: 2 ** 15, r: 8, p: 1, keylen: 32 };

export async function hashPassword(password, options = {}) {
  const { N, r, p, keylen } = { ...DEFAULTS, ...options };
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non empty string');
  }
  const salt = randomBytes(16);
  // maxmem has to be raised to match N, or scrypt refuses at this cost.
  const derived = await scrypt(password, salt, keylen, { N, r, p, maxmem: 256 * N * r });
  return [
    'scrypt', N, r, p, keylen,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || typeof password !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 7 || parts[0] !== 'scrypt') return false;
  const N = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  const keylen = Number.parseInt(parts[4], 10);
  if (![N, r, p, keylen].every(Number.isFinite)) return false;
  const salt = Buffer.from(parts[5], 'base64url');
  const expected = Buffer.from(parts[6], 'base64url');
  if (expected.length !== keylen) return false;
  let derived;
  try {
    derived = await scrypt(password, salt, keylen, { N, r, p, maxmem: 256 * N * r });
  } catch {
    return false;
  }
  return timingSafeEqual(derived, expected);
}

// Not a policy engine. Enough that a break-glass password is not "password".
export function passwordProblems(password) {
  const problems = [];
  if (typeof password !== 'string' || password.length < 14) {
    problems.push('must be at least 14 characters');
  }
  if (typeof password === 'string' && password.length > 256) {
    problems.push('must be 256 characters or fewer');
  }
  if (typeof password === 'string' && /^[a-zA-Z]+$/.test(password)) {
    problems.push('must not be letters alone');
  }
  return problems;
}

// base64url can occasionally come out as letters alone, which its own rules
// refuse. Generating again is cheaper than reasoning about how often.
export function generatePassword(bytes = 18) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = randomBytes(bytes).toString('base64url');
    if (passwordProblems(candidate).length === 0) return candidate;
  }
  throw new Error('Could not generate a password that passes its own rules');
}
