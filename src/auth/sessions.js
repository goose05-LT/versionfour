// Server side sessions. The cookie carries a signed session id and nothing
// else, so what the browser holds is a pointer and never a claim.

import config from '../config.js';
import * as sessionStore from '../stores/sessionStore.js';
import {
  newSessionId,
  parseCookies,
  serialiseCookie,
  sessionState,
  sign,
  verify,
} from '../domain/sessionToken.js';

const HOUR_MS = 60 * 60 * 1000;

export function idleMs() {
  return config.sessionIdleHours * HOUR_MS;
}

export async function startSession(req, res, { tenantId, userId, authMethod }) {
  const id = newSessionId();
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * HOUR_MS);
  const session = await sessionStore.create(tenantId, {
    id,
    userId,
    authMethod,
    expiresAt,
    ip: clientIp(req),
    userAgent: userAgentOf(req),
  });
  setCookie(res, sign(id, config.appSecret), { expires: expiresAt });
  return session;
}

export async function endSession(req, res, reason = 'signed out') {
  const id = sessionIdFromRequest(req);
  if (id) await sessionStore.revoke(id, reason);
  clearCookie(res);
  return Boolean(id);
}

export function sessionIdFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[config.sessionCookieName];
  if (!token) return null;
  return verify(token, config.appSecret);
}

// Attaches req.session and req.user when the session is live. It does not
// refuse anything: requireAuth does that, so a public route can still know
// who is asking.
export async function attachSession(req, res, next) {
  req.session = null;
  req.user = null;
  const id = sessionIdFromRequest(req);
  if (!id) return next();

  let row;
  try {
    row = await sessionStore.findLive(id);
  } catch (err) {
    return next(err);
  }

  const state = sessionState(row, { idleMs: idleMs() });
  if (!state.live) {
    if (row && state.reason !== 'revoked') {
      await sessionStore.revoke(id, state.reason).catch(() => {});
    }
    clearCookie(res);
    req.sessionEndedReason = state.reason;
    return next();
  }

  // A user suspended or deleted while signed in stops being signed in now,
  // not at expiry.
  if (row.userStatus !== 'active') {
    await sessionStore.revoke(id, 'user is not active').catch(() => {});
    clearCookie(res);
    req.sessionEndedReason = 'suspended';
    return next();
  }

  req.session = {
    id: row.id,
    tenantId: row.tenantId,
    authMethod: row.authMethod,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
  req.user = {
    id: row.userId,
    tenantId: row.tenantId,
    email: row.userEmail,
    name: row.userName,
    accessLevel: row.userAccessLevel,
    // What that level lets them do, read with the session so no route
    // has to go and ask. The administrator level stores nothing and is
    // answered in code, which is why this can be empty and still mean
    // everything. Ask through can() rather than reading it here.
    permissions: row.userPermissions ?? [],
    status: row.userStatus,
    // The mode travels with the session. The clients it names are
    // fetched by attachEntitlement, and only when the mode is not
    // 'all', so the common case costs no extra query.
    clientAccess: { mode: row.userClientAccess ?? 'all', clientIds: [] },
  };

  sessionStore.touch(id).catch(() => {});
  return next();
}

export function setCookie(res, value, { expires } = {}) {
  res.append('Set-Cookie', serialiseCookie(config.sessionCookieName, value, {
    expires,
    httpOnly: true,
    // publicOrigin, not the request: behind the App Service proxy
    // req.protocol reads http even though the browser is on https.
    secure: config.publicOrigin.startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
  }));
}

export function clearCookie(res) {
  res.append('Set-Cookie', serialiseCookie(config.sessionCookieName, '', {
    expires: new Date(0),
    httpOnly: true,
    secure: config.publicOrigin.startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
  }));
}

export function clientIp(req) {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded !== '') {
      return forwarded.split(',')[0].trim().slice(0, 64);
    }
  }
  return (req.socket?.remoteAddress ?? null)?.slice(0, 64) ?? null;
}

export function userAgentOf(req) {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 500) : null;
}
