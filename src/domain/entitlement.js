// Which clients a person is allowed to see.
//
// Pure. No database, no request, no session: the rules are the part
// most likely to be wrong and the part hardest to see going wrong in
// production, so they are testable without mocks.
//
// Three modes. The whole difference between them is what happens to a
// client that does not exist yet:
//
//   all     every client, including the ones imported tomorrow
//   except  every client but the named ones. A new client IS seen
//   only    the named ones and nothing else. A new client is NOT seen
//
// "Except" is a standing permission with holes cut in it and keeps up
// with the client list on its own. "Only" is a fixed list and stays
// fixed on purpose. Somebody handed three clients does not silently
// acquire the fourth because an import ran overnight.
//
// Hiding is not access control. Nothing in this file draws anything:
// it answers yes or no, and the answer is used on the server before
// the data leaves it.

export const MODES = ['all', 'except', 'only'];

// The shape everything else in the codebase passes around. Anything
// unrecognised becomes the narrowest reading rather than the widest:
// a mode nobody meant must not turn into "sees everything".
export function normalise(raw) {
  const mode = MODES.includes(raw?.mode) ? raw.mode : 'all';
  const named = Array.isArray(raw?.clientIds) ? raw.clientIds : [];
  const clientIds = [...new Set(named.filter((id) => typeof id === 'string' && id !== ''))];
  // The list means nothing on 'all', and carrying it would let a stale
  // list come back to life the moment somebody flips the mode.
  return { mode, clientIds: mode === 'all' ? [] : clientIds };
}

// The one question. Everything else here is built on it.
export function canSee(access, clientId) {
  if (!clientId) return false;
  const { mode, clientIds } = normalise(access);
  if (mode === 'all') return true;
  const named = clientIds.includes(clientId);
  return mode === 'only' ? named : !named;
}

// True when there is nothing to filter, so a caller can skip the work
// rather than build a clause that matches everything.
//
// 'except' with an empty list is the same answer as 'all' today, and
// deliberately is NOT the same setting: somebody who has been given
// "all but these" and then had the last exception removed still means
// "all but exceptions", and the next client they are kept out of is
// one row rather than a mode change.
export function seesEverything(access) {
  const { mode, clientIds } = normalise(access);
  return mode === 'all' || (mode === 'except' && clientIds.length === 0);
}

// 'only' with nothing named sees no clients at all. That is a real
// setting and not a mistake, so it is said out loud rather than
// quietly read as 'all', which is the direction this kind of bug
// always fails in.
export function seesNothing(access) {
  const { mode, clientIds } = normalise(access);
  return mode === 'only' && clientIds.length === 0;
}

// Filters rows that each carry a client. Used where the honest answer
// is "the ones you may see" rather than a refusal: a list.
export function visibleRows(access, rows, clientIdOf = (row) => row.clientId) {
  if (seesEverything(access)) return rows;
  return rows.filter((row) => canSee(access, clientIdOf(row)));
}

// What an administrator is about to save, checked before it is saved.
// `known` is the set of client ids that exist, because never trust a
// computed value from the client includes the list of things it names.
export function problems(patch, { known = null } = {}) {
  const found = [];
  if (!MODES.includes(patch?.mode)) {
    found.push('mode must be all, except or only');
    return found;
  }
  const ids = Array.isArray(patch?.clientIds) ? patch.clientIds : [];
  if (patch.mode !== 'all' && !Array.isArray(patch?.clientIds)) {
    found.push('clientIds must be a list');
  }
  if (ids.length > 2000) found.push('too many clients at once');
  if (known) {
    for (const id of ids) {
      if (!known.has(id)) {
        found.push('that is not a client');
        break;
      }
    }
  }
  return found;
}

// One sentence for a screen, and for an audit row, that says what the
// setting does rather than what it is called. `named` is how many
// clients are on the list; it is passed in because this file does not
// read anything.
export function describe(access, { named = null } = {}) {
  const normalised = normalise(access);
  const count = named ?? normalised.clientIds.length;
  if (normalised.mode === 'all') return 'Every client, including new ones';
  if (normalised.mode === 'except') {
    if (count === 0) return 'Every client, including new ones, with no exceptions set';
    return `Every client except ${count}, and new clients are included`;
  }
  if (count === 0) return 'No clients at all';
  return `${count} ${count === 1 ? 'client' : 'clients'} only, and new clients are not added`;
}
