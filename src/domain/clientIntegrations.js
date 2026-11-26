// Which outside systems know about this client, and which of them this
// client is actually joined to. Pure: no database, no network.
//
// Four states, and they are four different facts. A documentation
// platform that renders any two of them the same has lied about where
// its information comes from, which is the one thing it cannot afford.
//
//   mapped               connected, and this client has an id in it
//   connectedNotMapped   we hold credentials, this client is not joined
//   notConnected         the connector exists, nobody has set it up
//   notBuilt             nothing reads from it yet
//
// "No active integrations" and "we have not built that yet" are the two
// that get confused, and the difference is whether anybody can do
// something about it today.

export const STATES = Object.freeze([
  'mapped', 'connectedNotMapped', 'notConnected', 'notBuilt',
]);

// How a client is joined to each vendor. One entry per connector that can
// carry a client id, which today is Halo alone: the RMM and the network
// connectors have no client mapping on `clients` yet, and inventing one
// here would put a column in the browser that does not exist in the
// database.
const JOINS = Object.freeze({
  halo: {
    idField: 'haloId',
    urlField: 'haloUrl',
    label: 'Client',
  },
});

function stateFor({ available, configured, externalId }) {
  if (!available) return 'notBuilt';
  if (!configured) return 'notConnected';
  return externalId === null || externalId === undefined ? 'connectedNotMapped' : 'mapped';
}

const SENTENCE = Object.freeze({
  mapped: 'Joined to this client, and reading.',
  connectedNotMapped: 'Set up for Lindentech, but this client is not joined to anything in it. That is a gap in the mapping rather than a statement about the client.',
  notConnected: 'Nobody has given VersionFour credentials for this, so it cannot say anything about this client.',
  notBuilt: 'Nothing reads from this yet. It is in the connector list, not in the product.',
});

// Any client's Halo join can be set here. Our own company's is the one
// that means something different, and the two sentences above are wrong
// about it in both directions: a client that is joined is in the import
// and is kept up to date by it, while we are joined for what hangs off
// the record and never for the record itself. See migration 041.
const SELF_SENTENCE = Object.freeze({
  mapped: 'Joined to the Halo client that is us. Sites, people and assets are pulled from it, and each of those says on its own screen when it was last pulled. Our name, status and top level are ours, and no sync changes them.',
  connectedNotMapped: 'Halo is connected, but nobody has said which Halo client is us. Until somebody does, nothing here is pulled in and everything about us was typed by a person.',
});

// catalogue: the connector catalogue, { kind, provider, label, category, available }
// configured: the credential rows that exist, { kind, provider, enabled }
// client:     the client record, carrying haloId / haloUrl and lastSyncedAt
export function describeClientIntegrations({
  catalogue = [],
  configured = [],
  client = {},
} = {}) {
  const isSelf = client.isSelf === true;
  const have = new Map(
    configured.map((row) => [`${row.kind}:${row.provider}`, row]),
  );

  const rows = catalogue.map((entry) => {
    const credential = have.get(`${entry.kind}:${entry.provider}`) ?? null;
    // Credentials that exist but are switched off are not credentials you
    // can read with, and saying "connected" about them would be wrong.
    const configuredHere = Boolean(credential) && credential.enabled !== false;
    const join = JOINS[entry.provider] ?? null;
    const externalId = join ? (client[join.idField] ?? null) : null;

    const state = stateFor({
      available: entry.available === true,
      configured: configuredHere,
      externalId,
    });

    // Any client, not only our own company: one may be documented here
    // before it exists in the PSA, and the two have to become one row
    // when it does. Halo alone, because Halo is the only join that
    // exists on `clients`, and only when the credentials are actually
    // there: a button that cannot work is worse than no button.
    const linkable = entry.provider === 'halo' && configuredHere;

    return {
      kind: entry.kind,
      provider: entry.provider,
      name: entry.label,
      category: entry.category ?? null,
      state,
      detail: (isSelf && entry.provider === 'halo' ? SELF_SENTENCE[state] : null)
        ?? SENTENCE[state],
      // The server decides what can be edited, not the browser.
      linkable,
      externalId: externalId === null || externalId === undefined ? null : String(externalId),
      idLabel: join?.label ?? null,
      url: state === 'mapped' && join ? (client[join.urlField] ?? null) : null,
      // Only an integration that is actually joined can say when it last
      // brought anything in. Everything else reports nothing rather than
      // a date that would read as a sync that happened.
      lastSyncedAt: state === 'mapped' ? (client.lastSyncedAt ?? null) : null,
    };
  });

  // Joined first, then the ones somebody could do something about, then
  // the ones nobody can.
  const order = { mapped: 0, connectedNotMapped: 1, notConnected: 2, notBuilt: 3 };
  rows.sort((a, b) => (order[a.state] - order[b.state]) || a.name.localeCompare(b.name));

  return {
    rows,
    active: rows.filter((r) => r.state === 'mapped').length,
    // The headline sentence, so the pane and the rail agree.
    anyActive: rows.some((r) => r.state === 'mapped'),
  };
}
