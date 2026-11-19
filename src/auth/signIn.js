// The sign in service. Orchestrates Entra, the stores and the audit log.
// Routes stay thin by calling into here.
//
// The rule this file exists to enforce: signing in with a Lindentech account
// proves who you are. It does not decide you should have an account. Every
// path below looks for a row an administrator created, and refuses when
// there is not one.

import { randomBytes } from 'node:crypto';

import config from '../config.js';
import { encrypt, decrypt } from '../secretbox.js';
import { verifyTotp, generateSecret, provisioningUri } from '../domain/totp.js';
import { safeRedirect } from '../domain/oidcClaims.js';
import * as entra from './entra.js';
import * as sessions from './sessions.js';
import { hashPassword, verifyPassword } from './password.js';
import * as userStore from '../stores/userStore.js';
import * as authFlowStore from '../stores/authFlowStore.js';
import { Actions } from '../audit/auditService.js';

export class SignInError extends Error {
  constructor(message, { status = 401, reason = 'denied', publicMessage = null } = {}) {
    super(message);
    this.name = 'SignInError';
    this.status = status;
    this.reason = reason;
    // What the browser is told. Deliberately vaguer than what is logged, so
    // the sign in screen is not an account directory.
    this.publicMessage = publicMessage ?? 'That sign in was refused.';
  }
}

const GENERIC_REFUSAL = 'That sign in was refused. If you should have access, ask an administrator.';

// --- Entra, the primary path ------------------------------------------------

export async function beginEntraSignIn(req, { tenantId, redirectTo = '/' }) {
  const state = entra.createState();
  const nonce = entra.createNonce();
  const pkce = entra.createPkcePair();

  await authFlowStore.createFlow(tenantId, {
    state,
    nonce,
    codeVerifier: pkce.verifier,
    redirectTo: safeRedirect(redirectTo, '/'),
    ip: sessions.clientIp(req),
  });

  const url = await entra.buildAuthorizeUrl({
    state,
    nonce,
    codeChallenge: pkce.challenge,
  });

  await req.audit({
    tenantId,
    action: Actions.SIGNIN_STARTED,
    outcome: 'ok',
    detail: { method: 'entra' },
  });

  return { url };
}

export async function completeEntraSignIn(req, res, { state, code }) {
  // Consumed on first use, so a replayed callback finds nothing.
  const flow = state ? await authFlowStore.consumeFlow(state) : null;
  if (!flow) {
    await req.audit({
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      detail: { method: 'entra', reason: 'unknown or expired sign in state' },
    });
    throw new SignInError('Sign in state was not recognised', {
      publicMessage: 'That sign in took too long or was already used. Start again.',
    });
  }

  const tenantId = flow.tenantId;

  let identity;
  try {
    const tokens = await entra.exchangeCode({ code, codeVerifier: flow.codeVerifier });
    identity = await entra.verifyIdToken(tokens.id_token, { nonce: flow.nonce });
  } catch (err) {
    await req.audit({
      tenantId,
      action: Actions.SIGNIN_ERROR,
      outcome: 'error',
      detail: { method: 'entra', reason: err.message },
    });
    throw new SignInError(err.message, {
      status: err.status ?? 502,
      reason: 'error',
      publicMessage: 'Entra could not complete that sign in.',
    });
  }

  // No just-in-time provisioning. Matched on the directory object id once
  // linked, on email before that, and never created here.
  let user = await userStore.findByEntraOid(tenantId, identity.oid);
  if (!user && identity.email) {
    user = await userStore.findByEmail(tenantId, identity.email);
  }

  if (!user) {
    await req.audit({
      tenantId,
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      actorLabel: identity.email,
      detail: {
        method: 'entra',
        reason: 'no account has been created for this sign in name',
        entraOid: identity.oid,
      },
    });
    throw new SignInError(`No VersionFour account for ${identity.email}`, {
      publicMessage: GENERIC_REFUSAL,
    });
  }

  if (user.status !== 'active') {
    await req.audit({
      tenantId,
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      actorUserId: user.id,
      actorLabel: user.email,
      detail: { method: 'entra', reason: `account is ${user.status}` },
    });
    throw new SignInError(`Account is ${user.status}`, { publicMessage: GENERIC_REFUSAL });
  }

  // Entra has already done MFA, so an SSO user does not do TOTP again.
  const linkedOid = user.entraOid !== identity.oid;
  // The row as it now is, not as it was read: what comes back says the
  // account is linked, because by this line it is.
  const refreshed = await userStore.recordLogin(tenantId, user.id, {
    method: 'entra',
    entraOid: identity.oid,
  }) ?? user;
  const session = await sessions.startSession(req, res, {
    tenantId,
    userId: user.id,
    authMethod: 'entra',
  });

  await req.audit({
    tenantId,
    action: Actions.SIGNIN_OK,
    outcome: 'ok',
    actorUserId: user.id,
    actorLabel: user.email,
    objectType: 'session',
    objectId: session.id,
    detail: { method: 'entra', linkedOid },
  });

  return { user: refreshed, redirectTo: safeRedirect(flow.redirectTo, '/') };
}

// --- Password, the break-glass path -----------------------------------------

export async function beginPasswordSignIn(req, { tenantId, email, password }) {
  if (!config.passwordLoginEnabled) {
    await req.audit({
      tenantId,
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      actorLabel: typeof email === 'string' ? email.slice(0, 200) : null,
      detail: { method: 'password', reason: 'password login is switched off' },
    });
    throw new SignInError('Password login is switched off', {
      status: 403,
      publicMessage: 'Password sign in is switched off. Use your Lindentech account.',
    });
  }

  const user = typeof email === 'string' ? await userStore.findByEmail(tenantId, email) : null;

  // The password is verified even when there is no user, against a hash that
  // cannot match, so a missing account and a wrong password take the same
  // time to refuse.
  const hash = user?.passwordHash ?? DUMMY_HASH;
  const passwordOk = await verifyPassword(String(password ?? ''), hash);

  const refuse = async (reason) => {
    await req.audit({
      tenantId,
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      actorUserId: user?.id ?? null,
      actorLabel: typeof email === 'string' ? email.slice(0, 200) : null,
      detail: { method: 'password', reason },
    });
    throw new SignInError(reason, { publicMessage: GENERIC_REFUSAL });
  };

  if (!user) return refuse('no account for that address');
  if (user.status !== 'active') return refuse(`account is ${user.status}`);
  if (!user.passwordHash) return refuse('account has no break-glass password');
  if (!passwordOk) return refuse('password did not match');

  // TOTP is mandatory on this path. A user with no secret cannot be let in
  // on the password alone, so one is issued and confirmed by the first
  // correct code.
  let totpSecret = user.totpSecret ? decrypt(user.totpSecret) : null;
  let enrolling = false;
  if (!totpSecret || !user.totpConfirmedAt) {
    enrolling = true;
    if (!totpSecret) {
      totpSecret = generateSecret();
      await userStore.update(tenantId, user.id, user.version, {
        totpSecret: encrypt(totpSecret),
      });
    }
  }

  const challenge = await authFlowStore.createChallenge(tenantId, {
    id: randomBytes(32).toString('base64url'),
    userId: user.id,
    ip: sessions.clientIp(req),
  });

  await req.audit({
    tenantId,
    action: Actions.TOTP_CHALLENGED,
    outcome: 'ok',
    actorUserId: user.id,
    actorLabel: user.email,
    detail: { method: 'password', enrolling },
  });

  return {
    challengeId: challenge.id,
    enrolling,
    // Only ever returned to the person who just proved the password, and
    // only while they have no confirmed authenticator.
    provisioningUri: enrolling
      ? provisioningUri({ secret: totpSecret, account: user.email })
      : null,
  };
}

export async function completeTotp(req, res, { challengeId, code }) {
  const challenge = challengeId ? await authFlowStore.findChallenge(challengeId) : null;
  if (!challenge) {
    await req.audit({
      action: Actions.TOTP_FAILED,
      outcome: 'denied',
      detail: { reason: 'unknown or expired challenge' },
    });
    throw new SignInError('Challenge is unknown or expired', {
      publicMessage: 'That code request expired. Sign in again.',
    });
  }

  const tenantId = challenge.tenantId;
  const attempt = await authFlowStore.recordChallengeAttempt(challengeId);
  if (!attempt.ok) {
    await req.audit({
      tenantId,
      action: Actions.TOTP_FAILED,
      outcome: 'denied',
      actorUserId: challenge.userId,
      detail: { reason: attempt.exhausted ? 'too many codes tried' : 'challenge no longer valid' },
    });
    throw new SignInError('Too many attempts', {
      publicMessage: 'Too many codes were tried. Sign in again.',
    });
  }

  const user = await userStore.findById(tenantId, challenge.userId);
  const secret = user?.totpSecret ? decrypt(user.totpSecret) : null;

  if (!user || user.status !== 'active' || !secret || !verifyTotp(secret, code)) {
    await req.audit({
      tenantId,
      action: Actions.TOTP_FAILED,
      outcome: 'denied',
      actorUserId: challenge.userId,
      actorLabel: user?.email ?? null,
      detail: { reason: 'code did not match', attempt: attempt.attempts },
    });
    throw new SignInError('Code did not match', {
      publicMessage: 'That code was not right. Try the next one.',
    });
  }

  await authFlowStore.consumeChallenge(challengeId);

  if (!user.totpConfirmedAt) {
    await userStore.update(tenantId, user.id, user.version, {
      totpConfirmedAt: new Date(),
    });
    await req.audit({
      tenantId,
      action: Actions.TOTP_ENROLLED,
      outcome: 'ok',
      actorUserId: user.id,
      actorLabel: user.email,
      detail: {},
    });
  }

  // Read back after the enrolment above, so what comes back does not say the
  // authenticator is missing at the moment it was confirmed.
  const refreshed = await userStore.recordLogin(tenantId, user.id, { method: 'password' }) ?? user;
  const session = await sessions.startSession(req, res, {
    tenantId,
    userId: user.id,
    authMethod: 'password',
  });

  await req.audit({
    tenantId,
    action: Actions.SIGNIN_OK,
    outcome: 'ok',
    actorUserId: user.id,
    actorLabel: user.email,
    objectType: 'session',
    objectId: session.id,
    detail: { method: 'password' },
  });

  return { user: refreshed };
}

export async function signOut(req, res) {
  const user = req.user;
  const sessionId = req.session?.id ?? null;
  await sessions.endSession(req, res, 'signed out');
  if (user) {
    await req.audit({
      tenantId: user.tenantId,
      action: Actions.SIGNOUT,
      outcome: 'ok',
      actorUserId: user.id,
      actorLabel: user.email,
      objectType: 'session',
      objectId: sessionId,
      detail: {},
    });
  }
  return true;
}

// A real scrypt hash of a value nobody holds, so the no-user path does the
// same work as the wrong-password path.
const DUMMY_HASH = await hashPassword(randomBytes(32).toString('base64url'));
