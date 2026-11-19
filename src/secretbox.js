// AES-256-GCM for secrets at rest. One key, from config, and a versioned
// string format so the key can be rotated later without guessing.
//
// Format: v1.<iv>.<tag>.<ciphertext>, each part base64url.

import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

import config from './config.js';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFrom(material) {
  const key = Buffer.from(material ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  }
  return key;
}

export function encrypt(plaintext, { key = config.encryptionKey } = {}) {
  if (plaintext === null || plaintext === undefined) return null;
  const k = keyFrom(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, k, iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decrypt(packed, { key = config.encryptionKey } = {}) {
  if (packed === null || packed === undefined || packed === '') return null;
  const parts = String(packed).split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Ciphertext is not in the expected format');
  }
  const k = keyFrom(key);
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const ciphertext = Buffer.from(parts[3], 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Ciphertext is not in the expected format');
  }
  const decipher = createDecipheriv(ALGORITHM, k, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(`${VERSION}.`) &&
    value.split('.').length === 4;
}

// Connector secrets are masked on read and preserved if blank on write, so
// nobody has to retype a secret to change the field next to it.
export const MASK = '********';

export function mask(value) {
  return value ? MASK : null;
}

export function isMask(value) {
  return value === MASK;
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
