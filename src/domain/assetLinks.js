// How one asset relates to another. Pure: no database, no network.
//
// Every relation has an inverse, and that is the whole design. "A
// manages B" and "B is managed by A" are one fact, so one row is stored
// and the far end is drawn with the other word. Storing both directions
// is how two rows that are meant to agree stop agreeing.
//
// A short list on purpose, the same reasoning as the six field types: a
// vocabulary somebody can hold in their head beats one that can express
// anything. Each of these came from a real thing Lindentech needs to
// write down.

export const RELATIONS = Object.freeze([
  {
    key: 'manages',
    label: 'manages',
    inverse: 'is managed by',
    // The one that prompted all of this. An iLO, an iDRAC, an IPMI
    // board: a separate address on a separate network that controls a
    // machine, and the thing you need at 2am when the machine is down.
    hint: 'An out-of-band controller and the machine it controls.',
  },
  {
    key: 'part_of',
    label: 'is part of',
    inverse: 'contains',
    hint: 'A component of something documented as one thing: a camera in a meeting room system.',
  },
  {
    key: 'installed_on',
    label: 'is installed on',
    inverse: 'runs',
    hint: 'Software or a virtual machine, and what it sits on.',
  },
  {
    key: 'connected_to',
    label: 'is connected to',
    inverse: 'is connected to',
    symmetric: true,
    hint: 'A physical or network connection where neither end is the parent.',
  },
  {
    key: 'powers',
    label: 'powers',
    inverse: 'is powered by',
    hint: 'A UPS, a PDU, and what depends on it.',
  },
  {
    key: 'backs_up',
    label: 'backs up',
    inverse: 'is backed up by',
    hint: 'What protects what. Worth being explicit about.',
  },
  {
    key: 'replaces',
    label: 'replaces',
    inverse: 'was replaced by',
    hint: 'The old one and the new one, so history is not lost when something is retired.',
  },
]);

const BY_KEY = new Map(RELATIONS.map((r) => [r.key, r]));

export function relation(key) {
  return BY_KEY.get(key) ?? null;
}

// What a person is about to save, checked before anything is written.
// `sameClient` is established by the caller from the database: the
// browser does not get to assert that two assets belong together.
export function validateRelationship({ fromAssetId, toAssetId, relationKey, note } = {}, {
  sameClient = false,
} = {}) {
  if (!fromAssetId || !toAssetId) return { ok: false, error: 'Two assets are needed' };
  if (fromAssetId === toAssetId) {
    return { ok: false, error: 'An asset cannot be related to itself' };
  }
  if (!BY_KEY.has(relationKey)) return { ok: false, error: 'That is not a relationship we record' };
  // Not a tidiness rule. Every read of client data is checked against
  // one client, and a link spanning two of them would be a way to see
  // an asset belonging to a client somebody cannot open.
  if (!sameClient) {
    return { ok: false, error: 'Both assets have to belong to the same client' };
  }

  const cleaned = String(note ?? '').replace(/\s+/g, ' ').trim();
  if (cleaned.length > 500) return { ok: false, error: 'That note is too long' };

  return {
    ok: true,
    value: { fromAssetId, toAssetId, relation: relationKey, note: cleaned === '' ? null : cleaned },
  };
}

// Every relationship touching one asset, said from that asset's point of
// view. A row where this asset is the `to` end reads with the inverse
// word and points at the `from` end, which is the only reason one row
// can serve both pages.
export function describeFor(assetId, rows = []) {
  const out = [];
  for (const row of rows) {
    const spec = BY_KEY.get(row.relation);
    // A relation key the code no longer knows is still a fact somebody
    // recorded. It is shown as itself rather than dropped.
    const outward = row.fromAssetId === assetId;
    const other = outward
      ? { id: row.toAssetId, name: row.toAssetName, typeName: row.toTypeName }
      : { id: row.fromAssetId, name: row.fromAssetName, typeName: row.fromTypeName };

    out.push({
      id: row.id,
      relation: row.relation,
      // The word this end reads with.
      label: spec ? (outward ? spec.label : spec.inverse) : row.relation,
      symmetric: spec?.symmetric === true,
      outward,
      other,
      note: row.note ?? null,
      source: row.source ?? 'manual',
      version: row.version,
    });
  }

  // Grouped by the word, so a server with six links reads as a list of
  // kinds rather than a jumble.
  out.sort((a, b) => a.label.localeCompare(b.label)
    || (a.other.name ?? '').localeCompare(b.other.name ?? ''));
  return out;
}

export function groupByLabel(described = []) {
  const groups = new Map();
  for (const row of described) {
    if (!groups.has(row.label)) groups.set(row.label, []);
    groups.get(row.label).push(row);
  }
  return [...groups.entries()].map(([label, rows]) => ({ label, rows }));
}
