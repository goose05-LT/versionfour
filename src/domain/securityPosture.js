// What a client is protected by, assembled from three different kinds of
// answer and never pretending they are one kind.
//
// Glyn, 07/12/2026, on the Security section: sub-headings, the ability to
// add items that are not plan features, and "evidence collection from
// mappings and integrations or have standalone".
//
// So an item can be answered twice. Huntress says EDR is active on
// forty-seven machines. A technician says they checked it in November.
// Those are different claims with different ages and different failure
// modes, and the one thing this file must never do is average them.
//
// The house rule decides what happens when they disagree:
//
//   "Hand-written beats imported, and imported never silently overwrites
//    it. If a technician typed something and an import disagrees, that
//    raises a conflict for a person to resolve. It does not win by being
//    newer."
//
// So the person's answer is the one shown, and the disagreement is drawn
// beside it rather than resolved quietly in here.
//
// Pure. No database, no network, no clock except the one handed in.

// Five, because "not applicable" and "not in place" are opposite facts
// about a client, and so are "not in place" and "nobody has said". A
// section that renders those three the same is a section that cannot be
// trusted at 2am, which is the only hour it matters.
export const STATES = Object.freeze([
  { key: 'in_place', name: 'In place', tone: 'good' },
  { key: 'partial', name: 'Partly in place', tone: 'warn' },
  { key: 'not_in_place', name: 'Not in place', tone: 'bad' },
  { key: 'not_applicable', name: 'Not applicable', tone: '' },
  { key: 'unknown', name: 'Nobody has said', tone: '' },
]);

export const STATE_KEYS = Object.freeze(STATES.map((s) => s.key));

const NAMES = new Map(STATES.map((s) => [s.key, s.name]));

export function stateName(key) {
  return NAMES.get(key) ?? 'Nobody has said';
}

// What a vendor reading amounts to, in the five states above.
//
// Only three of its states are an answer. notMapped, notJoined, notSynced
// and pending all mean the same thing here: nobody has asked the system
// yet, or the system has not been joined to this client. None of them is
// evidence that a control is missing, and treating them as one would put a
// red chip on every client of a vendor we have not finished wiring up.
export function fromSystem(reading) {
  const state = reading?.state ?? null;
  if (state === 'active') return 'in_place';
  if (state === 'partial') return 'partial';
  if (state === 'inactive') return 'not_in_place';
  return null;
}

function asDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const DAY = 24 * 60 * 60 * 1000;

// One item's answer, from whichever of the two sources have one.
export function answerFor({ reading = null, evidence = null, today = new Date() } = {}) {
  const system = fromSystem(reading);
  const person = evidence && STATE_KEYS.includes(evidence.state) && evidence.state !== 'unknown'
    ? evidence.state
    : null;

  const now = asDate(today) ?? new Date();
  const due = asDate(evidence?.reviewDue);
  // Stale is about the person's answer only. A vendor reading has its own
  // age, said by the source line under the table, and a connector that
  // stopped running is a different problem from a review nobody did.
  const stale = Boolean(person && due && due.getTime() < now.getTime());

  if (!system && !person) {
    return {
      state: 'unknown', from: null, conflict: false, disagreement: null,
      stale: false, staleByDays: null,
    };
  }

  const base = {
    stale,
    staleByDays: stale ? Math.floor((now.getTime() - due.getTime()) / DAY) : null,
  };

  if (system && !person) {
    return { ...base, state: system, from: 'system', conflict: false, disagreement: null };
  }
  if (person && !system) {
    return { ...base, state: person, from: 'person', conflict: false, disagreement: null };
  }
  if (system === person) {
    return { ...base, state: person, from: 'both', conflict: false, disagreement: null };
  }

  // They disagree. The person's answer stands, and the disagreement is
  // handed up rather than settled here.
  return {
    ...base,
    state: person,
    from: 'person',
    conflict: true,
    disagreement: { system, person },
  };
}

// They pay for it and it is not there. The row somebody wants in a QBR,
// and the one worth waking up for.
//
// Only where the plan actually says yes. An add-on nobody took up is not
// a gap, and neither is a feature nobody has decided about: calling
// either one a gap would bury the real ones.
export function isGap(entitlement, answer) {
  if (entitlement?.included !== 'yes') return false;
  return answer.state === 'not_in_place' || answer.state === 'partial';
}

function blank() {
  const counts = {};
  for (const key of STATE_KEYS) counts[key] = 0;
  return counts;
}

// An item's name comes from its plan feature where it has one, so renaming
// a feature on the Plans screen renames it here too and the two screens
// cannot drift into calling one thing by two names.
export function nameOf(item, entitlement) {
  const fromFeature = entitlement?.name ?? item.featureName ?? null;
  if (item.featureId && fromFeature) return fromFeature;
  return item.name ?? fromFeature ?? 'Untitled item';
}

// The whole section: every heading, every item under it, every item
// answered, and the counts that let a heading be read without opening it.
export function buildAreas({
  areas = [], items = [], entitlements = new Map(), readings = new Map(),
  evidence = new Map(), today = new Date(),
} = {}) {
  const get = (map, key) => {
    if (key === null || key === undefined) return null;
    if (map instanceof Map) return map.get(String(key)) ?? null;
    return map?.[String(key)] ?? null;
  };

  const byArea = new Map(areas.map((area) => [String(area.id), []]));

  for (const item of items) {
    const entitlement = get(entitlements, item.featureId);
    const answer = answerFor({
      reading: get(readings, item.featureId),
      evidence: get(evidence, item.id),
      today,
    });
    const row = {
      ...item,
      name: nameOf(item, entitlement),
      standalone: !item.featureId,
      entitlement,
      reading: get(readings, item.featureId),
      evidence: get(evidence, item.id),
      answer,
      gap: isGap(entitlement, answer),
    };
    const list = byArea.get(String(item.areaId));
    // An item whose heading was deleted is still a real item. Dropping it
    // silently would lose somebody's work without deleting it.
    if (list) list.push(row);
  }

  return areas.map((area) => {
    const rows = (byArea.get(String(area.id)) ?? [])
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
        || String(a.name).localeCompare(String(b.name)));
    const counts = blank();
    for (const row of rows) counts[row.answer.state] += 1;
    return {
      ...area,
      items: rows,
      counts,
      total: rows.length,
      gaps: rows.filter((r) => r.gap).length,
      conflicts: rows.filter((r) => r.answer.conflict).length,
      stale: rows.filter((r) => r.answer.stale).length,
      // An empty heading is drawn and said out loud rather than hidden.
      // "We have not looked at their network" and "their network is fine"
      // are the two facts this product exists to keep apart.
      empty: rows.length === 0,
    };
  });
}

// Items filed under no heading at all, which happens when a plan feature
// is added to the Security group and nobody puts it anywhere. Listed
// rather than dropped, because a security control missing from the
// security screen is the worst thing this section can do.
export function unfiled(features = [], items = []) {
  const filed = new Set(items.filter((i) => i.featureId).map((i) => String(i.featureId)));
  return features
    .filter((feature) => !filed.has(String(feature.featureId ?? feature.id)))
    .map((feature) => ({
      featureId: String(feature.featureId ?? feature.id),
      name: feature.name,
    }));
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// The line above the headings. Written from the counts rather than from a
// score, because a percentage here would be a number nobody can check and
// everybody would quote.
export function summarise(areas = []) {
  const rows = areas.flatMap((area) => area.items ?? []);
  if (rows.length === 0) return 'Nothing is listed under any heading yet.';

  const counts = blank();
  for (const row of rows) counts[row.answer.state] += 1;
  const gaps = rows.filter((r) => r.gap).length;
  const conflicts = rows.filter((r) => r.answer.conflict).length;
  const stale = rows.filter((r) => r.answer.stale).length;

  // Unknown first and on its own, because on a client nobody has assessed
  // it is the whole answer, and leading with "2 in place" out of forty
  // would be the most flattering way to say nothing is known.
  if (counts.unknown === rows.length) {
    return `Nobody has said anything about any of the ${rows.length} items here.`;
  }

  const said = [];
  if (counts.in_place) said.push(`${counts.in_place} in place`);
  if (counts.partial) said.push(`${counts.partial} partly`);
  if (counts.not_in_place) said.push(`${counts.not_in_place} not in place`);
  if (counts.not_applicable) said.push(`${counts.not_applicable} not applicable`);
  if (counts.unknown) said.push(`${counts.unknown} nobody has said`);

  let out = `${said.join(', ')}.`;
  if (gaps) out += ` ${plural(gaps, 'thing they pay for is', 'things they pay for are')} not in place.`;
  if (conflicts) out += ` ${plural(conflicts, 'item disagrees', 'items disagree')} with what the systems report.`;
  if (stale) out += ` ${plural(stale, 'is', 'are')} overdue a review.`;
  return out;
}
