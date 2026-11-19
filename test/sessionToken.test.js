import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  newSessionId,
  parseCookies,
  serialiseCookie,
  sessionState,
  sign,
  verify,
} from '../src/domain/sessionToken.js';

const SECRET = 'a secret long enough to be plausible as an APP_SECRET';

describe('sign and verify', () => {
  it('round trips a session id', () => {
    const id = newSessionId();
    assert.equal(verify(sign(id, SECRET), SECRET), id);
  });

  it('refuses a token signed with another secret', () => {
    const token = sign(newSessionId(), SECRET);
    assert.equal(verify(token, 'a different secret entirely, same length ok'), null);
  });

  it('refuses a tampered session id', () => {
    const id = newSessionId();
    const token = sign(id, SECRET);
    const [, signature] = token.split('.');
    assert.equal(verify(`${newSessionId()}.${signature}`, SECRET), null);
  });

  it('refuses rubbish without throwing, because a cookie is whatever was sent', () => {
    for (const bad of [null, undefined, '', 'nodot', '.', 'a.', 42, {}, [], 'a.b.c']) {
      assert.equal(verify(bad, SECRET), null);
    }
  });

  it('refuses when there is no secret rather than signing with nothing', () => {
    assert.throws(() => sign('abc', ''), /APP_SECRET/);
    assert.equal(verify('abc.def', ''), null);
  });

  it('gives a different id every time', () => {
    assert.notEqual(newSessionId(), newSessionId());
  });
});

describe('sessionState', () => {
  const now = Date.now();
  const live = {
    revokedAt: null,
    expiresAt: new Date(now + 3600_000).toISOString(),
    lastSeenAt: new Date(now - 60_000).toISOString(),
  };

  it('is live when nothing is wrong', () => {
    assert.deepEqual(sessionState(live, { now, idleMs: 3600_000 }), { live: true, reason: null });
  });

  it('is not live when there is no row', () => {
    assert.equal(sessionState(null, { now }).reason, 'missing');
  });

  it('is not live when revoked', () => {
    assert.equal(sessionState({ ...live, revokedAt: new Date() }, { now }).reason, 'revoked');
  });

  it('is not live past absolute expiry', () => {
    const expired = { ...live, expiresAt: new Date(now - 1).toISOString() };
    assert.equal(sessionState(expired, { now }).reason, 'expired');
  });

  it('is not live past the idle window', () => {
    const idle = { ...live, lastSeenAt: new Date(now - 7200_000).toISOString() };
    assert.equal(sessionState(idle, { now, idleMs: 3600_000 }).reason, 'idle');
  });

  it('ignores the idle window when none is given', () => {
    const idle = { ...live, lastSeenAt: new Date(now - 7200_000).toISOString() };
    assert.equal(sessionState(idle, { now }).live, true);
  });
});

describe('parseCookies', () => {
  it('reads a normal header', () => {
    assert.deepEqual(parseCookies('a=1; b=2'), { a: '1', b: '2' });
  });

  it('decodes percent encoding', () => {
    assert.deepEqual(parseCookies('v4sid=a%2Bb'), { v4sid: 'a+b' });
  });

  it('keeps the first of a repeated name', () => {
    assert.deepEqual(parseCookies('a=1; a=2'), { a: '1' });
  });

  it('survives malformed input', () => {
    assert.deepEqual(parseCookies(''), {});
    assert.deepEqual(parseCookies(null), {});
    assert.deepEqual(parseCookies('novalue; =2; a=3'), { a: '3' });
    assert.deepEqual(parseCookies('a=%E0%A4%A'), { a: '%E0%A4%A' });
  });
});

describe('serialiseCookie', () => {
  it('is HttpOnly, SameSite and path scoped by default', () => {
    const cookie = serialiseCookie('v4sid', 'abc');
    assert.ok(cookie.startsWith('v4sid=abc; '));
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('SameSite=Lax'));
    assert.ok(cookie.includes('Path=/'));
    assert.ok(!cookie.includes('Secure'));
  });

  it('adds Secure when asked', () => {
    assert.ok(serialiseCookie('v4sid', 'abc', { secure: true }).includes('Secure'));
  });

  it('percent encodes the value', () => {
    assert.ok(serialiseCookie('v4sid', 'a b').startsWith('v4sid=a%20b'));
  });
});
