// What kind of thing a system is.
//
// A fixed list rather than a table, because this is a vocabulary and not
// data: it describes the shape of the tooling market, which changes on a
// timescale of years, and a free text field would have given us "RMM",
// "rmm", "Remote monitoring" and "monitoring" inside a month. The same
// reasoning as RESPONSIBILITIES in securityPosture.js.
//
// Kept in step with the CHECK constraint in migration 052. Both halves,
// because the list here gives the screen its labels and its order, and
// the constraint is what a request that skips the service runs into.
//
// Area is deliberately not in here. Whose area a system is gets answered
// by a team, which is a row somebody maintains in Admin, because that
// list is about how Lindentech is organised and that does change.

export const SYSTEM_TYPES = Object.freeze([
  { key: 'psa', name: 'Service management' },
  { key: 'rmm', name: 'Monitoring and management' },
  { key: 'identity', name: 'Identity and access' },
  { key: 'endpoint', name: 'Endpoint management' },
  { key: 'security', name: 'Security' },
  { key: 'network', name: 'Network' },
  { key: 'backup', name: 'Backup and recovery' },
  { key: 'collaboration', name: 'Collaboration and files' },
  { key: 'comms', name: 'Voice and communications' },
  { key: 'print', name: 'Print management' },
  { key: 'finance', name: 'Finance and billing' },
  { key: 'sales', name: 'Sales and quoting' },
  { key: 'documentation', name: 'Documentation' },
  { key: 'automation', name: 'Automation and integration' },
  { key: 'other', name: 'Something else' },
]);

export const SYSTEM_TYPE_KEYS = Object.freeze(SYSTEM_TYPES.map((t) => t.key));

// What nobody has said yet, said in those words.
//
// "Not said" and "Something else" are different facts and must never
// render the same: one is a job nobody has done, the other is a decision
// somebody made. 'other' is in the list above on purpose so that saying
// "this does not fit any of them" stays possible.
export function systemTypeName(key) {
  if (!key) return 'not said';
  return SYSTEM_TYPES.find((t) => t.key === key)?.name ?? 'an unknown kind';
}

export function isSystemType(key) {
  return SYSTEM_TYPE_KEYS.includes(key);
}

// The sort order of the list, for a screen grouping by it. Anything the
// list does not know sorts after everything it does, and the unclassified
// pile sorts last of all, because it is a job rather than a place.
export function systemTypeOrder(key) {
  if (!key) return Number.MAX_SAFE_INTEGER;
  const at = SYSTEM_TYPE_KEYS.indexOf(key);
  return at < 0 ? Number.MAX_SAFE_INTEGER - 1 : at;
}
