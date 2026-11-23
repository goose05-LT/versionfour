// Whether an import is turned on, and whether it has been configured
// enough to run for the first time.
//
// Pure. No database, no network.
//
// Two separate questions, and keeping them apart is the point:
//
//   **Turned on** is a decision taken when the integration is set up.
//   Lindentech reads clients, assets, users and agents from Halo. Somebody
//   else connecting their own Halo may want only clients. An import nobody
//   turned on is not a gap, it is a choice, and the screen says so.
//
//   **Configured** is the decisions that import needs before it can run
//   without doing something nobody meant. A client import with no top
//   level chosen would bring in every client Halo has ever billed. A
//   contact import with no filter would bring in 29,878 people.
//
// The gate is on the FIRST run only. After that, somebody who has looked
// at the numbers once can run it again without being asked to re-confirm
// what they already decided.

// What each import needs before anybody presses Run, in the words the
// screen uses. An import with an empty list needs nothing, and saying
// "nothing to configure" out loud beats an empty panel that looks broken.
export const REQUIREMENTS = Object.freeze({
  clients: [
    {
      key: 'filter',
      label: 'Choose which clients come in',
      why: 'Halo holds every client Lindentech has ever billed. Without a top level chosen, the import would bring in all of them.',
    },
  ],
  contacts: [
    {
      key: 'filter',
      label: 'Choose which of their people come in',
      why: 'Halo holds 29,878 contacts. Most have left, are service accounts, or have no address.',
    },
  ],
  assets: [
    {
      key: 'filter',
      label: 'Choose which assets come in',
      why: 'Halo holds 7,939 assets against managed clients and 2,996 of them are decommissioned, which is the difference between an asset list and an archive.',
    },
  ],
  agents: [],
});

// `state` is what the server found, not what a browser claimed:
//   { enabled, filterSaved, hasRun }
export function readiness(importKey, state = {}) {
  const required = REQUIREMENTS[importKey] ?? [];

  const outstanding = required.filter((item) => {
    if (item.key === 'filter') return state.filterSaved !== true;
    return false;
  });

  // Having run before is itself evidence somebody looked. Asking again
  // every time would be a dialog nobody reads.
  const configured = outstanding.length === 0 || state.hasRun === true;

  return {
    enabled: state.enabled === true,
    configured,
    // The only state that blocks the button, and it says which of the two
    // reasons it is rather than making somebody guess.
    canRun: state.enabled === true && configured,
    blockedBecause: state.enabled !== true
      ? 'notEnabled'
      : (configured ? null : 'notConfigured'),
    outstanding,
    // Nothing to configure is a fact worth stating.
    nothingToConfigure: required.length === 0,
  };
}

// Which imports an integration has been told to run. An absent setting is
// not an empty one: a tenant that has never been asked is different from
// a tenant that said no to everything, and the first should be prompted
// rather than quietly importing nothing.
export function enabledImports(saved, available = []) {
  const keys = available.map((row) => (typeof row === 'string' ? row : row.key));
  if (saved === null || saved === undefined) {
    return { chosen: null, asked: false, enabled: new Set() };
  }
  const chosen = {};
  for (const key of keys) chosen[key] = saved[key] === true;
  return {
    chosen,
    asked: true,
    enabled: new Set(keys.filter((key) => chosen[key])),
  };
}

// One sentence for the top of the Import screen.
export function describeSetup({ asked, enabled, total }) {
  if (!asked) {
    return 'Nobody has said what to import from this yet. Choose on the Integrations screen, and only what you choose appears here.';
  }
  if (enabled === 0) {
    return 'Nothing is turned on for this integration, which is a choice rather than a gap. Integrations is where that changes.';
  }
  return `${enabled} of ${total} turned on.`;
}
