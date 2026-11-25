// Joining a client to an organisation in a system that is not Halo.
// Pure: no database, no network.
//
// Nothing in a Huntress organisation points at a Halo client, and there
// is nowhere in Huntress to put a VersionFour id. So the only thing the
// two have in common is a name somebody typed twice, years apart, in two
// different products.
//
// That makes name matching a proposal and never a conclusion. This module
// says what it thinks and how sure it is; a person says yes. The one
// thing it must never do is link two clients to one organisation, because
// that puts one client's security posture on another client's page.

// Suffixes a company name carries in one system and not the other.
// Deliberately short. "Group", "Holdings" and "Services" are NOT here:
// they distinguish real and different companies from each other, and
// stripping them is how two clients collapse into one match.
const SUFFIXES = [
  'pty ltd', 'pty limited', 'pty', 'proprietary limited',
  'limited', 'ltd', 'incorporated', 'inc', 'llc', 'plc',
];

// The comparison key. Lowercase, punctuation out, whitespace collapsed,
// a trailing company suffix removed. Returns '' for anything with no
// letters or digits left, and an empty key never matches anything,
// including another empty key.
export function normaliseName(value) {
  let name = String(value ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  // Once only. "Smith Pty Ltd Ltd" is a typo, not two suffixes, and
  // stripping repeatedly would eat a company actually called Limited.
  for (const suffix of SUFFIXES) {
    if (name.endsWith(` ${suffix}`)) {
      name = name.slice(0, -(suffix.length + 1)).trim();
      break;
    }
  }

  return name;
}

export function namesMatch(a, b) {
  const left = normaliseName(a);
  if (left === '') return false;
  return left === normaliseName(b);
}

// What the matching screen draws.
//
//   organisations  [{ id, name }]        as the vendor reports them now
//   clients        [{ id, name, status }] ours
//   links          [{ clientId, externalId, externalName, matchedBy, confirmedAt }]
//
// Returns one row per organisation, plus the clients that have no link,
// plus the links whose organisation the vendor no longer reports.
export function matchOrganisations({
  organisations = [],
  clients = [],
  links = [],
} = {}) {
  const linkByExternal = new Map(
    links.map((link) => [String(link.externalId), link]),
  );
  const linkByClient = new Map(
    links.map((link) => [String(link.clientId), link]),
  );

  // Clients grouped by comparison key. A key with two clients under it
  // cannot propose either of them.
  const byKey = new Map();
  for (const client of clients) {
    const key = normaliseName(client.name);
    if (key === '') continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(client);
  }

  const draft = organisations.map((org) => {
    const externalId = String(org.id);
    const link = linkByExternal.get(externalId) ?? null;

    if (link) {
      const client = clients.find((c) => String(c.id) === String(link.clientId)) ?? null;
      return {
        externalId,
        externalName: org.name ?? null,
        state: 'linked',
        clientId: link.clientId,
        clientName: client?.name ?? link.clientName ?? null,
        matchedBy: link.matchedBy ?? null,
        confirmedAt: link.confirmedAt ?? null,
        // Named rather than silently corrected. A renamed organisation
        // may be the same company or may be a reused shell, and only a
        // person knows which.
        renamedFrom: link.externalName && org.name && link.externalName !== org.name
          ? link.externalName
          : null,
        reason: null,
        candidates: [],
      };
    }

    const key = normaliseName(org.name);
    const candidates = (byKey.get(key) ?? [])
      // A client already joined to a different organisation is not a
      // candidate for this one.
      .filter((client) => !linkByClient.has(String(client.id)));

    let state = 'unmatched';
    let reason = null;
    if (candidates.length === 1) state = 'proposed';
    else if (candidates.length > 1) { state = 'ambiguous'; reason = 'twoClients'; }

    return {
      externalId,
      externalName: org.name ?? null,
      state,
      clientId: state === 'proposed' ? candidates[0].id : null,
      clientName: state === 'proposed' ? candidates[0].name : null,
      matchedBy: null,
      confirmedAt: null,
      renamedFrom: null,
      reason,
      candidates: candidates.map((c) => ({ id: c.id, name: c.name })),
    };
  });

  // Ambiguity runs both ways, and the second direction is the dangerous
  // one. "Acme" and "Acme Pty Ltd" are two organisations whose names both
  // land on one client, and each row on its own looks like a clean
  // proposal. Applied as a batch they would join one client to two
  // organisations, which the unique index would refuse halfway through.
  //
  // So a client proposed by more than one organisation is proposed by
  // none of them.
  const proposalsPerClient = new Map();
  for (const row of draft) {
    if (row.state !== 'proposed') continue;
    const key = String(row.clientId);
    proposalsPerClient.set(key, (proposalsPerClient.get(key) ?? 0) + 1);
  }

  const rows = draft.map((row) => {
    if (row.state !== 'proposed') return row;
    if ((proposalsPerClient.get(String(row.clientId)) ?? 0) < 2) return row;
    return {
      ...row,
      state: 'ambiguous',
      reason: 'twoOrganisations',
      candidates: row.candidates,
      clientId: null,
      clientName: null,
    };
  });

  const seen = new Set(organisations.map((org) => String(org.id)));

  // A link whose organisation the vendor no longer reports. Not deleted
  // here: a Huntress outage that returns a short list must not quietly
  // unjoin forty clients. Surfaced, for a person.
  const missing = links
    .filter((link) => !seen.has(String(link.externalId)))
    .map((link) => ({
      externalId: String(link.externalId),
      externalName: link.externalName ?? null,
      clientId: link.clientId,
      clientName: clients.find((c) => String(c.id) === String(link.clientId))?.name ?? null,
    }));

  const unjoined = clients
    .filter((client) => !linkByClient.has(String(client.id)))
    .map((client) => ({ id: client.id, name: client.name, status: client.status ?? null }));

  return {
    rows,
    missing,
    unjoined,
    counts: {
      organisations: organisations.length,
      linked: rows.filter((r) => r.state === 'linked').length,
      proposed: rows.filter((r) => r.state === 'proposed').length,
      ambiguous: rows.filter((r) => r.state === 'ambiguous').length,
      unmatched: rows.filter((r) => r.state === 'unmatched').length,
      missing: missing.length,
      unjoined: unjoined.length,
    },
  };
}

// The subset a bulk "accept the obvious ones" button may apply. Only the
// unambiguous proposals, and never a row a person has already touched.
export function acceptableProposals(result) {
  return (result?.rows ?? [])
    .filter((row) => row.state === 'proposed')
    .map((row) => ({
      clientId: row.clientId,
      externalId: row.externalId,
      externalName: row.externalName,
    }));
}

const STATE_SENTENCE = Object.freeze({
  linked: 'Joined to a client here.',
  proposed: 'One client here has the same name. Nobody has confirmed it.',
  ambiguous: 'More than one client here has this name, so it cannot be guessed.',
  unmatched: 'No client here has this name.',
});

// The two ambiguities are different problems and need different fixes,
// so they get different sentences rather than one that covers both.
const REASON_SENTENCE = Object.freeze({
  twoClients: 'More than one client here has this name, so it cannot be guessed.',
  twoOrganisations: 'More than one organisation over there has this name, and they cannot all be the same client.',
});

export function sentenceFor(state, reason = null) {
  if (reason && REASON_SENTENCE[reason]) return REASON_SENTENCE[reason];
  return STATE_SENTENCE[state] ?? null;
}
