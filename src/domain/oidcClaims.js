// Pure: what an Entra id_token has to say before it is believed, and which
// account it claims to be. Signature verification is separate, in
// auth/entra.js, because it needs the network.

const CLOCK_SKEW_SECONDS = 120;

// Entra issues v2.0 tokens with the directory tenant id in the issuer, even
// when the authorize request used an alias such as "organizations".
export function issuerMatches(issuer, expected, tid) {
  if (typeof issuer !== 'string' || !expected) return false;
  if (issuer === expected) return true;
  if (!tid) return false;
  const withTid = expected.replace(/\{tenantid\}/i, tid);
  return issuer === withTid;
}

export function verifyClaims(claims, { expectedIssuer, clientId, nonce, now = Date.now(), skewSeconds = CLOCK_SKEW_SECONDS } = {}) {
  const nowSeconds = Math.floor(now / 1000);
  const fail = (reason) => ({ ok: false, reason });

  if (!claims || typeof claims !== 'object') return fail('token has no claims');
  if (!issuerMatches(claims.iss, expectedIssuer, claims.tid)) return fail('issuer does not match');

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!clientId || !audiences.includes(clientId)) return fail('audience is not this application');

  if (typeof claims.exp !== 'number') return fail('token has no expiry');
  if (claims.exp + skewSeconds < nowSeconds) return fail('token has expired');

  if (typeof claims.nbf === 'number' && claims.nbf - skewSeconds > nowSeconds) {
    return fail('token is not valid yet');
  }
  if (typeof claims.iat === 'number' && claims.iat - skewSeconds > nowSeconds) {
    return fail('token was issued in the future');
  }

  // nonce ties this token to the authorize request this process started.
  if (nonce) {
    if (claims.nonce !== nonce) return fail('nonce does not match the sign in that started');
  }

  if (!claims.oid && !claims.sub) return fail('token identifies no account');

  return { ok: true, reason: null };
}

// Entra puts the sign in name in different claims depending on the account
// type. Absent is not empty: returning null here is how the caller knows to
// refuse rather than to invent an address.
export function emailFromClaims(claims) {
  if (!claims || typeof claims !== 'object') return null;
  const candidates = [claims.email, claims.preferred_username, claims.upn, claims.unique_name];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.includes('@')) {
      return candidate.trim().toLowerCase();
    }
  }
  return null;
}

export function nameFromClaims(claims) {
  if (!claims || typeof claims !== 'object') return null;
  if (typeof claims.name === 'string' && claims.name.trim() !== '') return claims.name.trim();
  const given = typeof claims.given_name === 'string' ? claims.given_name.trim() : '';
  const family = typeof claims.family_name === 'string' ? claims.family_name.trim() : '';
  const joined = `${given} ${family}`.trim();
  return joined === '' ? null : joined;
}

export function identityFromClaims(claims) {
  return {
    oid: typeof claims?.oid === 'string' ? claims.oid : (claims?.sub ?? null),
    tid: typeof claims?.tid === 'string' ? claims.tid : null,
    email: emailFromClaims(claims),
    name: nameFromClaims(claims),
  };
}

// The open redirect check. A sign in may return the browser to a path inside
// this application and nowhere else.
export function safeRedirect(target, fallback = '/') {
  if (typeof target !== 'string' || target === '') return fallback;
  if (!target.startsWith('/')) return fallback;
  // "//host" and "/\host" are both read as protocol relative by browsers.
  const second = target.charAt(1);
  if (second === '/' || second === String.fromCharCode(92)) return fallback;
  if (target.includes('\n') || target.includes('\r')) return fallback;
  return target;
}
