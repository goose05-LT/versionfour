// Hiding is not access control. A nav link that is not drawn is not a
// permission, so every protected route goes through one of these.

import { Actions } from '../audit/auditService.js';
import * as permissions from '../domain/permissions.js';

export function requireAuth(req, res, next) {
  if (req.user) return next();
  return res.status(401).json({
    error: 'not signed in',
    reason: req.sessionEndedReason ?? null,
  });
}

// What an account may do, asked one permission at a time.
//
// Glyn, 09/12/2026: "I think we will have other roles that determine
// permissions around what they can add, edit or view or delete in this
// platform."
//
// Every route says which permission it needs, and a test walks the
// router stack to make sure none of them forgot. Default deny: a route
// with no permission on it is a bug the test catches, not a door that
// quietly stands open.
export function can(permission) {
  if (!permissions.isPermission(permission)) {
    // Thrown at import, not at request time. A typo in a permission name
    // would otherwise be a route that nobody can reach, discovered by a
    // technician at 2am rather than by the process that starts the app.
    throw new Error(`no such permission: ${permission}`);
  }
  const guard = (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'not signed in' });
    }
    if (!holds(req.user, permission)) {
      req.audit({
        action: Actions.SIGNIN_DENIED,
        outcome: 'denied',
        objectType: 'route',
        objectId: req.path,
        detail: { reason: 'permission', permission },
      }).catch(() => {});
      // The same answer a route that does not exist gives, so the shape
      // of what somebody cannot reach is not readable from outside it.
      return res.status(404).json({ error: 'not found' });
    }
    return next();
  };
  // Carried on the function so the coverage test can read it back off
  // the router stack. Asking Express what a route is gated by is
  // otherwise guesswork about closure names.
  guard.permission = permission;
  return guard;
}

// A route deliberately open to anybody signed in. Signing in and signing
// out, and search, which returns only what entitlement already allows.
//
// It exists so that "every route declares what it needs" stays true and
// the test can hold us to it. An unguarded route and a route somebody
// decided should be open look identical in a diff otherwise.
export function signedIn() {
  const guard = (req, res, next) => requireAuth(req, res, next);
  guard.permission = 'OPEN';
  return guard;
}

// A route anybody can reach, signed in or not: signing in itself, the
// OIDC callback, and signing out. Declared rather than left bare so
// that "every route says what it needs" is true of all of them, and a
// route somebody forgot cannot pass for one somebody opened.
export function anyone() {
  const guard = (req, res, next) => next();
  guard.permission = "PUBLIC";
  return guard;
}

// Does this account hold this permission? One place, so the answer on a
// screen and the answer at a route cannot drift apart.
export function holds(user, permission) {
  if (!user) return false;
  if (!permissions.isPermission(permission)) return false;
  // The administrator level holds everything, including anything added
  // after today. Stored permissions would have left each new area
  // switched off for the people whose job is to switch it on.
  if (user.accessLevel === permissions.ADMIN_KEY) return true;
  // Missing rather than empty means a level that no longer exists or a
  // read that was not updated. Fail closed: nobody being able to do
  // something gets reported in a minute, everybody being able to does
  // not get reported at all.
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}
