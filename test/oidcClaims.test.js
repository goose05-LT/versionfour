import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  emailFromClaims,
  identityFromClaims,
  issuerMatches,
  nameFromClaims,
  safeRedirect,
  verifyClaims,
} from '../src/domain/oidcClaims.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = '99999999-8888-7777-6666-555555555555';
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const NOW = 1_700_000_000_000;
const NOW_SECONDS = NOW / 1000;

function claims(overrides = {}) {
  return {
    iss: ISSUER,
    aud: CLIENT,
    tid: TENANT,
    oid: 'abc-oid',
    sub: 'abc-sub',
    exp: NOW_SECONDS + 3600,
    iat: NOW_SECONDS - 10,
    nbf: NOW_SECONDS - 10,
    nonce: 'the-nonce',
    preferred_username: 'Glyn@Example.com',
    name: 'Glyn Wilks',
    ...overrides,
  };
}

describe('verifyClaims', () => {
  const options = { expectedIssuer: ISSUER, clientId: CLIENT, nonce: 'the-nonce', now: NOW };

  it('accepts a well formed token', () => {
    assert.deepEqual(verifyClaims(claims(), options), { ok: true, reason: null });
  });

  it('accepts an array audience that contains this client', () => {
    assert.equal(verifyClaims(claims({ aud: ['other', CLIENT] }), options).ok, true);
  });

  it('refuses another application audience', () => {
    const result = verifyClaims(claims({ aud: 'someone-else' }), options);
    assert.equal(result.ok, false);
    assert.match(result.reason, /audience/);
  });

  it('refuses another issuer', () => {
    const result = verifyClaims(claims({ iss: 'https://evil.example/v2.0' }), options);
    assert.match(result.reason, /issuer/);
  });

  it('refuses an expired token outside the skew window', () => {
    const result = verifyClaims(claims({ exp: NOW_SECONDS - 300 }), options);
    assert.match(result.reason, /expired/);
  });

  it('allows a little clock skew on expiry', () => {
    assert.equal(verifyClaims(claims({ exp: NOW_SECONDS - 30 }), options).ok, true);
  });

  it('refuses a token that is not valid yet', () => {
    const result = verifyClaims(claims({ nbf: NOW_SECONDS + 600 }), options);
    assert.match(result.reason, /not valid yet/);
  });

  it('refuses a replayed nonce', () => {
    const result = verifyClaims(claims({ nonce: 'somebody elses' }), options);
    assert.match(result.reason, /nonce/);
  });

  it('refuses a token with no expiry at all', () => {
    const { exp, ...rest } = claims();
    assert.match(verifyClaims(rest, options).reason, /no expiry/);
  });

  it('refuses a token identifying no account', () => {
    const { oid, sub, ...rest } = claims();
    assert.match(verifyClaims(rest, options).reason, /no account/);
  });

  it('refuses nothing at all', () => {
    assert.equal(verifyClaims(null, options).ok, false);
    assert.equal(verifyClaims('a string', options).ok, false);
  });
});

describe('issuerMatches', () => {
  it('matches exactly', () => {
    assert.equal(issuerMatches(ISSUER, ISSUER), true);
  });

  it('substitutes the tenant id placeholder discovery returns', () => {
    const template = 'https://login.microsoftonline.com/{tenantid}/v2.0';
    assert.equal(issuerMatches(ISSUER, template, TENANT), true);
  });

  it('refuses the placeholder form with the wrong tenant', () => {
    const template = 'https://login.microsoftonline.com/{tenantid}/v2.0';
    assert.equal(issuerMatches(ISSUER, template, 'another-tenant'), false);
  });
});

describe('reading an identity out of claims', () => {
  it('prefers email, then preferred_username, then upn', () => {
    assert.equal(emailFromClaims({ email: 'A@b.com' }), 'a@b.com');
    assert.equal(emailFromClaims({ preferred_username: 'C@d.com' }), 'c@d.com');
    assert.equal(emailFromClaims({ upn: 'E@f.com' }), 'e@f.com');
  });

  it('returns null rather than inventing an address', () => {
    assert.equal(emailFromClaims({ preferred_username: 'not-an-address' }), null);
    assert.equal(emailFromClaims({}), null);
    assert.equal(emailFromClaims(null), null);
  });

  it('falls back to given and family name', () => {
    assert.equal(nameFromClaims({ given_name: 'Glyn', family_name: 'Wilks' }), 'Glyn Wilks');
    assert.equal(nameFromClaims({ name: '  Glyn Wilks  ' }), 'Glyn Wilks');
    assert.equal(nameFromClaims({}), null);
  });

  it('falls back from oid to sub', () => {
    assert.equal(identityFromClaims({ sub: 'only-sub' }).oid, 'only-sub');
    assert.equal(identityFromClaims({ oid: 'the-oid', sub: 'the-sub' }).oid, 'the-oid');
  });
});

describe('safeRedirect', () => {
  it('allows a path inside the application', () => {
    assert.equal(safeRedirect('/clients/42'), '/clients/42');
  });

  it('refuses an absolute URL', () => {
    assert.equal(safeRedirect('https://evil.example/steal'), '/');
  });

  it('refuses a protocol relative URL in either slash form', () => {
    assert.equal(safeRedirect('//evil.example'), '/');
    assert.equal(safeRedirect('/' + String.fromCharCode(92) + 'evil.example'), '/');
  });

  it('refuses a header split attempt', () => {
    assert.equal(safeRedirect('/ok\nLocation: https://evil.example'), '/');
  });

  it('falls back for anything that is not a string path', () => {
    assert.equal(safeRedirect(undefined), '/');
    assert.equal(safeRedirect(''), '/');
    assert.equal(safeRedirect(42), '/');
    assert.equal(safeRedirect('relative'), '/');
    assert.equal(safeRedirect(undefined, '/somewhere'), '/somewhere');
  });
});
