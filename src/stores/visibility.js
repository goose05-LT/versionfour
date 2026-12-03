// The entitlement rules, as a WHERE clause.
//
// The rules themselves live in domain/entitlement.js and are pure. This
// is the one place that turns them into SQL, so a store never writes
// its own version of them and the two cannot drift.
//
// Used where filtering in the database is the right answer: the client
// list, and search. Where a route has already fetched one record, the
// question is `canSee` and not a clause.

import { normalise, seesEverything } from '../domain/entitlement.js';

// `column` is the client id column, written with its table alias.
// `push` takes a value, adds it to the caller's parameter list and
// returns its placeholder, so this works with any numbering scheme.
//
// Returns null when there is nothing to add, rather than the string
// 'TRUE'. A caller that forgets to handle null gets a syntax error on
// the first run instead of a clause that silently matches everything,
// which is the direction this kind of mistake must never fail in.
export function visibilityClause(access, column, push) {
  if (seesEverything(access)) return null;
  const { mode, clientIds } = normalise(access);

  // 'only' with nothing named is a real setting: no clients at all.
  // An empty ANY() would be correct here anyway, but saying it plainly
  // means the intent survives somebody reading this at 2am.
  if (mode === 'only' && clientIds.length === 0) return 'FALSE';

  const param = push(clientIds);
  return mode === 'only'
    ? `${column} = ANY(${param}::uuid[])`
    : `NOT (${column} = ANY(${param}::uuid[]))`;
}
