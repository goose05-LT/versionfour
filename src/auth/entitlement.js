// Entitlement on the request.
//
// The rules are in domain/entitlement.js and the clause is in
// stores/visibility.js. This is where a request gets the answer, and
// where a route refuses.
//
// Two things to know before changing anything here.
//
// A client somebody may not see returns the same 404 as a client that
// does not exist. Not a 403. A 403 tells the asker that the row is
// real, and the list of our clients is itself worth something.
//
// A refusal is written to the audit log. Everywhere else the
// interesting event is a read; here it is the read that did not
// happen, because the 404 means nothing else in the system will ever
// mention it.

import * as userStore from '../stores/userStore.js';
import * as clientStore from '../stores/clientStore.js';
import { canSee, seesEverything } from '../domain/entitlement.js';
import { Actions } from '../audit/auditService.js';

// Attaches req.canSeeClient. Runs after attachSession, which has
// already put the mode on req.user.
//
// For somebody on 'all', which is every account until an administrator
// says otherwise, this costs nothing: no query, and a predicate that
// returns true. The extra read happens only for people who have been
// narrowed.
export async function attachEntitlement(req, _res, next) {
  if (!req.user) {
    // Nobody is asking, so nothing is visible. requireAuth is what
    // actually refuses; this is here so a predicate always exists and
    // a missing guard fails closed rather than throwing.
    req.canSeeClient = () => false;
    return next();
  }

  const access = req.user.clientAccess ?? { mode: 'all', clientIds: [] };

  if (access.mode === 'all') {
    req.canSeeClient = () => true;
    return next();
  }

  try {
    // Our own company is not a client and is not in this. See
    // migration 048 for the condition that holds it true.
    const [named, self] = await Promise.all([
      userStore.namedClients(req.user.tenantId, req.user.id),
      clientStore.findSelf(req.user.tenantId),
    ]);
    access.clientIds = named;
    req.user.clientAccess = access;
    req.selfClientId = self?.id ?? null;
  } catch (err) {
    return next(err);
  }

  req.canSeeClient = (clientId) => {
    if (!clientId) return false;
    if (req.selfClientId && clientId === req.selfClientId) return true;
    return canSee(access, clientId);
  };
  return next();
}

// What a route calls once it knows which client a record belongs to.
// Returns true when it has answered, so the caller reads:
//
//   if (await refuse(req, res, document.clientId)) return;
//
// The audit row is awaited rather than fired and forgotten. A refusal
// that is not recorded is a refusal nobody can review, and this is the
// one path where there is no other trace at all.
export async function refuse(req, res, clientId, what = {}) {
  if (req.canSeeClient?.(clientId)) return false;
  await req.audit({
    action: Actions.CLIENT_ACCESS_DENIED,
    outcome: 'denied',
    objectType: what.objectType ?? 'client',
    objectId: what.objectId ?? clientId ?? null,
    clientId: clientId ?? null,
    detail: { path: req.path, mode: req.user?.clientAccess?.mode ?? null },
  }).catch(() => {});
  res.status(404).json({ error: 'not found' });
  return true;
}

// The access a store clause needs. One accessor so no route reaches
// into req.user and builds its own shape.
export function accessOf(req) {
  return req.user?.clientAccess ?? { mode: 'all', clientIds: [] };
}

// True when there is nothing to filter. Lets a list route skip the
// work rather than walk every row for an answer that is always yes.
export function unrestricted(req) {
  return seesEverything(accessOf(req));
}
