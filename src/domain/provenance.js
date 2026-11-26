// Where a record came from, and when it was last true.
//
// Pure. No database, no network.
//
// Two of the honest-data rules in CLAUDE.md are really one question asked of
// every imported record, so they get one module rather than being retyped in
// each feature:
//
//   Absent is not empty. "We have not pulled the firewall rules" and "this
//   firewall has no rules" are opposite facts.
//
//   Not synced is not up to date. Every imported record carries when it was
//   last fetched, and the screen says so. A stale page that looks fresh is
//   worse than no page at all.
//
// Hand-written is the highest trust there is here, and it is the thing an
// import must never quietly overwrite. So it is a source like any other and
// says so on screen, rather than being the silent default that everything
// else is compared against.

export const HAND = 'hand';

// Shipped with VersionFour rather than fetched from anywhere. A third
// kind of trust: nobody here wrote it, and no sync will refresh it, so
// neither of the two sentences above is the truth about it.
export const CATALOGUE = 'catalogue';

const HOUR = 60 * 60 * 1000;

// How old a fetched record may be before the screen should say so. A day,
// because the sync runs daily. Anything older means a run did not happen or
// did not reach this record, and both are worth seeing.
export const STALE_AFTER_HOURS = 36;

export function isHandWritten(source) {
  return (source ?? HAND) === HAND;
}

// Null when it was never fetched, which is not the same as zero.
export function ageInHours(lastFetchedAt, now = new Date()) {
  if (!lastFetchedAt) return null;
  const then = new Date(lastFetchedAt);
  if (Number.isNaN(then.getTime())) return null;
  return (now.getTime() - then.getTime()) / HOUR;
}

// The three states, kept apart on purpose. A record that has never been
// fetched is not stale, it is unknown, and a screen that renders those the
// same is the failure this whole module exists to prevent.
export function freshness(lastFetchedAt, now = new Date(), staleAfterHours = STALE_AFTER_HOURS) {
  const hours = ageInHours(lastFetchedAt, now);
  if (hours === null) return { state: 'never', hours: null, stale: false };
  if (hours > staleAfterHours) return { state: 'stale', hours, stale: true };
  return { state: 'fresh', hours, stale: false };
}

function roughAge(hours) {
  if (hours < 1) return 'in the last hour';
  if (hours < 24) {
    const n = Math.round(hours);
    return `${n} hour${n === 1 ? '' : 's'} ago`;
  }
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

// One sentence a screen can print without having to decide anything itself.
export function describeSource(
  { source, systemName, lastFetchedAt } = {},
  now = new Date(),
) {
  if (isHandWritten(source)) {
    return {
      source: HAND,
      label: 'Written by hand',
      detail: 'A person wrote this. An import will not overwrite it.',
      stale: false,
      state: 'hand',
    };
  }

  // A catalogue record is never fetched, so "never fetched" would be
  // true and useless. What somebody needs to know is that it came with
  // the product and is theirs to edit.
  if (source === CATALOGUE) {
    return {
      source: CATALOGUE,
      label: 'From the catalogue',
      detail: 'This came with VersionFour rather than being written here. Edit it and it is yours: nothing will overwrite it.',
      stale: false,
      state: 'catalogue',
    };
  }

  const where = systemName ?? source;
  const { state, hours, stale } = freshness(lastFetchedAt, now);

  if (state === 'never') {
    return {
      source,
      label: `From ${where}`,
      // The sentence that matters. Nobody should read a blank field as a
      // statement about the client's network.
      detail: `Never fetched from ${where}. This is what we have not pulled, not what is not there.`,
      stale: false,
      state,
    };
  }

  return {
    source,
    label: `From ${where}`,
    detail: `Fetched ${roughAge(hours)}${stale ? ', which is older than it should be' : ''}.`,
    stale,
    state,
  };
}

// For a list: how many of these can be trusted as current, and how many
// cannot. Counted rather than averaged, because an average hides the one
// record that is six months old.
export function countFreshness(records = [], now = new Date()) {
  const counts = { hand: 0, catalogue: 0, fresh: 0, stale: 0, never: 0, total: records.length };
  for (const record of records) {
    if (isHandWritten(record?.source)) {
      counts.hand += 1;
      continue;
    }
    // Counted apart rather than as never fetched, which it technically
    // is and which would read as a sync that has not run.
    if (record?.source === CATALOGUE) {
      counts.catalogue += 1;
      continue;
    }
    counts[freshness(record?.lastFetchedAt, now).state] += 1;
  }
  return counts;
}
