// Hiding is not access control. A nav link that is not drawn is not a
// permission, so every protected route goes through one of these.

import { Actions } from '../audit/auditService.js';

export function requireAuth(req, res, next) {
  if (req.user) return next();
  return res.status(401).json({
    error: 'not signed in',
    reason: req.sessionEndedReason ?? null,
  });
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'not signed in' });
  }
  if (req.user.accessLevel !== 'admin') {
    // A refused attempt at an administrator screen is worth a row.
    req.audit({
      action: Actions.SIGNIN_DENIED,
      outcome: 'denied',
      objectType: 'route',
      objectId: req.path,
      detail: { reason: 'not an administrator' },
    }).catch(() => {});
    // Same answer a non existent route gives, so the shape of the
    // administrator surface is not readable from outside it.
    return res.status(404).json({ error: 'not found' });
  }
  return next();
}
