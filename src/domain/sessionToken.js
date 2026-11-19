// Pure: the cookie value is a session id and an HMAC of it, and nothing
// else. No user data travels in the cookie, so revoking the row in sessions
// ends the session immediately rather than at expiry.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const SEPARATOR = '.';

export function newSessionId(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function signature(sessionId, secret) {
  return createHmac('sha256', String(secret)).update(String(sessionId)).digest('base64url');
}

export function sign(sessionId, secret) {
  if (!secret) throw new Error('APP_SECRET is not set, so sessions cannot be signed');
  return `${sessionId}${SEPARATOR}${signature(sessionId, secret)}`;
}

// Returns the session id, or null. Never throws on malformed input, because
// the input is a cookie and anybody can send anything.
export function verify(token, secret) {
  if (typeof token !== 'string' || !secret) return null;
  const index = token.lastIndexOf(SEPARATOR);
  if (index <= 0) return null;
  const sessionId = token.slice(0, index);
  const provided = token.slice(index + 1);
  const expected = signature(sessionId, secret);
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return null;
  return timingSafeEqual(a, b) ? sessionId : null;
}

// A session is live if it is not revoked, not past expiry, and has been seen
// recently enough. Idle timeout is separate from absolute expiry so a laptop
// left open overnight is not the same as a twelve hour working day.
export function sessionState(session, { now = Date.now(), idleMs } = {}) {
  if (!session) return { live: false, reason: 'missing' };
  if (session.revokedAt) return { live: false, reason: 'revoked' };
  if (new Date(session.expiresAt).getTime() <= now) return { live: false, reason: 'expired' };
  if (idleMs && new Date(session.lastSeenAt).getTime() + idleMs <= now) {
    return { live: false, reason: 'idle' };
  }
  return { live: true, reason: null };
}

export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || header === '') return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (name === '') continue;
    const value = part.slice(index + 1).trim();
    if (out[name] !== undefined) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export function serialiseCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.expires) parts.push(`Expires=${new Date(options.expires).toUTCString()}`);
  parts.push(`Path=${options.path ?? '/'}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  return parts.join('; ');
}
