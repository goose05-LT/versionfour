// Whether a sync run that did not throw actually worked.
//
// Found on 08/12/2026. The EasyDMARC nightly sync had been reporting
// `ok` for days while reading nothing at all:
//
//   { organisations: 2, groups: 17, joined: 12, read: 0, failed: 12 }
//
// An import that catches its own per-client failures and counts them
// returns normally, and the wrapper finished every such run with a
// hardcoded 'ok'. Catching a failure properly made it invisible, which
// is the worst possible reward for handling errors well.
//
// Pure: given what an import reported, say whether part of it failed.

// The one key that means "this many could not be read".
//
// Only `failed`, deliberately. `missing` means different things in
// different imports: for EasyDMARC it is a client whose domain group has
// gone, which is a read that did not happen; for the asset import it is
// an asset Halo no longer returns, which is a finding and not a failure
// at all. A rule that counted both would cry wolf on every asset sync,
// and a count nobody believes is worse than no count.
//
// An import that means something else by it says so with `failures`.
const FAILURE_KEY = 'failed';

export function failureCount(detail, failures = null) {
  if (!detail || typeof detail !== 'object') return 0;
  if (typeof failures === 'function') {
    const n = Number(failures(detail));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  const n = Number(detail[FAILURE_KEY]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function partOfItFailed(detail, failures = null) {
  return failureCount(detail, failures) > 0;
}

// What to write on the run row. The same word the audit log already
// uses, so the two cannot say different things about one run again.
export function outcomeOf(detail, failures = null) {
  return partOfItFailed(detail, failures) ? 'partial' : 'ok';
}
