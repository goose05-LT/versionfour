// Entra OIDC, authorization code with PKCE, authenticating this application
// with a certificate client assertion.
//
// Lindentech tenant policy blocks client secrets on app registrations, so
// there is no secret path here at all. Anything that says to paste a client
// secret is out of date.
//
// No OIDC library: the moving parts are a signed JWT, a form post and a
// signature check, and owning them is cheaper than owning a dependency.

import {
  createHash,
  createPublicKey,
  createSign,
  createVerify,
  randomBytes,
  randomUUID,
} from 'node:crypto';

import config from '../config.js';
import { verifyClaims, identityFromClaims } from '../domain/oidcClaims.js';

const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const JWKS_TTL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

let discoveryCache = null;
let jwksCache = null;

export class EntraError extends Error {
  constructor(message, { status = 502, detail = null } = {}) {
    super(message);
    this.name = 'EntraError';
    this.status = status;
    this.detail = detail;
  }
}

function assertConfigured() {
  if (!config.entra.configured) {
    throw new EntraError(
      'Entra sign in is not configured. Set ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_PRIVATE_KEY and ENTRA_CERTIFICATE.',
      { status: 503 },
    );
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok) {
    // Never the whole response. Entra error bodies carry correlation ids and
    // sometimes the sign in name.
    const code = body?.error ?? String(response.status);
    throw new EntraError(`Entra rejected the request (${code})`, {
      status: 502,
      detail: body?.error_description ? String(body.error_description).split('\n')[0] : null,
    });
  }
  return body;
}

export async function discover({ force = false } = {}) {
  assertConfigured();
  const now = Date.now();
  if (!force && discoveryCache && discoveryCache.expiresAt > now) return discoveryCache.document;
  const document = await fetchJson(config.entra.discoveryUrl);
  discoveryCache = { document, expiresAt: now + DISCOVERY_TTL_MS };
  return document;
}

// base64url(sha1(certificate DER)). Entra matches the assertion to the
// public key uploaded on the app registration by this thumbprint.
export function certificateThumbprint(pemText) {
  const body = String(pemText)
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/[^A-Za-z0-9+/=]/g, '');
  if (body === '') throw new EntraError('ENTRA_CERTIFICATE is not a PEM certificate', { status: 500 });
  const der = Buffer.from(body, 'base64');
  return createHash('sha1').update(der).digest('base64url');
}

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

// RS256 client assertion, valid for ten minutes and used once.
export function buildClientAssertion({ audience, now = Date.now() } = {}) {
  assertConfigured();
  const x5t = config.entra.x5t ?? certificateThumbprint(config.entra.certificate);
  const issuedAt = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT', x5t };
  const payload = {
    aud: audience,
    iss: config.entra.clientId,
    sub: config.entra.clientId,
    jti: randomUUID(),
    nbf: issuedAt - 60,
    iat: issuedAt,
    exp: issuedAt + 600,
  };
  const signingInput = `${base64urlJson(header)}.${base64urlJson(payload)}`;
  let signature;
  try {
    signature = createSign('RSA-SHA256')
      .update(signingInput)
      .sign(config.entra.privateKey)
      .toString('base64url');
  } catch (err) {
    throw new EntraError('ENTRA_PRIVATE_KEY could not sign the client assertion', {
      status: 500,
      detail: err.message,
    });
  }
  return `${signingInput}.${signature}`;
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, method: 'S256' };
}

export function createState() {
  return randomBytes(32).toString('base64url');
}

export function createNonce() {
  return randomBytes(32).toString('base64url');
}

export async function buildAuthorizeUrl({ state, nonce, codeChallenge, loginHint = null }) {
  const document = await discover();
  const url = new URL(document.authorization_endpoint);
  url.searchParams.set('client_id', config.entra.clientId);
  url.searchParams.set('response_type', 'code');
  // Built from config.publicOrigin, never from the request. Behind the App
  // Service proxy req.protocol reads http and the callback breaks.
  url.searchParams.set('redirect_uri', config.entra.redirectUri);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', config.entra.scopes);
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (loginHint) url.searchParams.set('login_hint', loginHint);
  return url.toString();
}

export async function exchangeCode({ code, codeVerifier }) {
  const document = await discover();
  const body = new URLSearchParams({
    client_id: config.entra.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.entra.redirectUri,
    code_verifier: codeVerifier,
    scope: config.entra.scopes,
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: buildClientAssertion({ audience: document.token_endpoint }),
  });
  return fetchJson(document.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
}

async function getJwks({ force = false } = {}) {
  const now = Date.now();
  if (!force && jwksCache && jwksCache.expiresAt > now) return jwksCache.keys;
  const document = await discover();
  const jwks = await fetchJson(document.jwks_uri);
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  jwksCache = { keys, expiresAt: now + JWKS_TTL_MS };
  return keys;
}

async function findSigningKey(kid) {
  let keys = await getJwks();
  let jwk = keys.find((k) => k.kid === kid);
  if (!jwk) {
    // Entra rolls signing keys without warning. One forced refresh, then it
    // is a real failure rather than a cache that needs waiting out.
    keys = await getJwks({ force: true });
    jwk = keys.find((k) => k.kid === kid);
  }
  if (!jwk) throw new EntraError('The token was signed by a key Entra does not publish');
  return createPublicKey({ key: jwk, format: 'jwk' });
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

// Verifies the signature, then the claims. Returns the identity Entra is
// asserting. It does not decide that identity may sign in: that is
// signIn.js, against a row an administrator created.
export async function verifyIdToken(idToken, { nonce, now = Date.now() } = {}) {
  if (typeof idToken !== 'string') throw new EntraError('Entra returned no id_token');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new EntraError('id_token is not a JWT');

  let header;
  let claims;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]);
  } catch {
    throw new EntraError('id_token could not be decoded');
  }

  if (header.alg !== 'RS256') {
    // "none" and anything symmetric are refused rather than negotiated.
    throw new EntraError(`id_token algorithm ${header.alg} is not accepted`);
  }

  const key = await findSigningKey(header.kid);
  const signed = createVerify('RSA-SHA256')
    .update(`${parts[0]}.${parts[1]}`)
    .verify(key, Buffer.from(parts[2], 'base64url'));
  if (!signed) throw new EntraError('id_token signature does not verify');

  const checked = verifyClaims(claims, {
    expectedIssuer: config.entra.issuer,
    clientId: config.entra.clientId,
    nonce,
    now,
  });
  if (!checked.ok) throw new EntraError(`id_token rejected: ${checked.reason}`, { status: 401 });

  const identity = identityFromClaims(claims);
  if (!identity.email) {
    throw new EntraError('Entra returned no sign in name for this account', { status: 401 });
  }
  return identity;
}

export function resetCaches() {
  discoveryCache = null;
  jwksCache = null;
}
