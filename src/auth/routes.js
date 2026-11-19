// Thin routes. Every decision is in signIn.js; this file reads the request,
// calls one function and shapes the answer.

import express from 'express';

import config from '../config.js';
import * as signIn from './signIn.js';
import { publicUser } from '../stores/userStore.js';
import * as userStore from '../stores/userStore.js';
import { safeRedirect } from '../domain/oidcClaims.js';

const router = express.Router();

function signInProblemPage(res, message, status = 401) {
  const safe = String(message).replace(/[&<>"]/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  })[c]);
  return res.status(status).redirect(`/signin?error=${encodeURIComponent(safe)}`);
}

// Where the browser is sent to start an Entra sign in.
router.get('/signin', async (req, res, next) => {
  try {
    if (req.user) return res.redirect(safeRedirect(req.query.next, '/'));
    const { url } = await signIn.beginEntraSignIn(req, {
      tenantId: req.tenantId,
      redirectTo: req.query.next,
    });
    return res.redirect(url);
  } catch (err) {
    if (err.name === 'EntraError' || err.name === 'SignInError') {
      return signInProblemPage(res, err.publicMessage ?? err.message, err.status ?? 502);
    }
    return next(err);
  }
});

router.get('/callback', async (req, res, next) => {
  try {
    if (req.query.error) {
      // Entra said no before we ever saw a code.
      await req.audit({
        action: 'auth.signin.denied',
        outcome: 'denied',
        detail: { method: 'entra', reason: String(req.query.error).slice(0, 200) },
      });
      return signInProblemPage(res, 'Entra refused that sign in.');
    }
    const { redirectTo } = await signIn.completeEntraSignIn(req, res, {
      state: req.query.state,
      code: req.query.code,
    });
    return res.redirect(safeRedirect(redirectTo, '/'));
  } catch (err) {
    if (err.name === 'SignInError') {
      return signInProblemPage(res, err.publicMessage, err.status);
    }
    return next(err);
  }
});

// The break-glass path. Password, then a code, always.
router.post('/password', async (req, res, next) => {
  try {
    const result = await signIn.beginPasswordSignIn(req, {
      tenantId: req.tenantId,
      email: req.body?.email,
      password: req.body?.password,
    });
    return res.json({
      challengeId: result.challengeId,
      enrolling: result.enrolling,
      provisioningUri: result.provisioningUri,
    });
  } catch (err) {
    if (err.name === 'SignInError') {
      return res.status(err.status).json({ error: err.publicMessage });
    }
    return next(err);
  }
});

router.post('/totp', async (req, res, next) => {
  try {
    const { user } = await signIn.completeTotp(req, res, {
      challengeId: req.body?.challengeId,
      code: req.body?.code,
    });
    return res.json({ user: publicUser(user) });
  } catch (err) {
    if (err.name === 'SignInError') {
      return res.status(err.status).json({ error: err.publicMessage });
    }
    return next(err);
  }
});

router.post('/signout', async (req, res, next) => {
  try {
    await signIn.signOut(req, res);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Who the browser is talking as, and what the sign in screen may offer.
router.get('/me', async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        user: null,
        reason: req.sessionEndedReason ?? null,
        entraAvailable: config.entra.configured,
        passwordLoginEnabled: config.passwordLoginEnabled,
      });
    }
    const full = await userStore.findById(req.user.tenantId, req.user.id);
    return res.json({
      user: publicUser(full),
      session: {
        authMethod: req.session.authMethod,
        expiresAt: req.session.expiresAt,
      },
      entraAvailable: config.entra.configured,
      passwordLoginEnabled: config.passwordLoginEnabled,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
