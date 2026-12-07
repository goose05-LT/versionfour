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
    const mine = get(evidence, item.id);
    const row = {
      ...item,
      name: nameOf(item, entitlement),
      standalone: !item.featureId,
      entitlement,
      reading: get(readings, item.featureId),
      evidence: mine,
      answer,
      gap: isGap(entitlement, answer),
      // Everything a person wrote down that no system could have said.
      record: recordOf(item, mine, answer),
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
      // Not in place, and nobody has even told the client. A judgement
      // about us rather than about them.
      unraised: rows.filter((r) => r.record.unraised).length,
      // On something other than what we normally sell, which is a thing
      // to know before opening the wrong console.
      offStandard: rows.filter((r) => r.record.offStandard).length,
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
  const unraised = rows.filter((r) => r.record?.unraised).length;
  if (unraised) {
    out += ` ${plural(unraised, 'gap has', 'gaps have')} never been raised with them.`;
  }
  return out;
}

// --- what a person recorded, that no system could have -------------------
//
// Glyn, 07/12/2026: "need to still have places to add". Everything below
// is only here because no plan, mapping, integration or standard can
// answer it.

// Null is not "us". A row nobody has assigned reads as nobody having
// said, because assuming the generous answer about ourselves is how an
// MSP ends up believing it runs something it has never touched.
export const RESPONSIBILITIES = Object.freeze([
  { key: 'us', name: 'We run it' },
  { key: 'client', name: 'The client runs it' },
  { key: 'third_party', name: 'A third party runs it' },
  { key: 'shared', name: 'Shared between us' },
]);

export const RESPONSIBILITY_KEYS = Object.freeze(RESPONSIBILITIES.map((r) => r.key));

export const CLIENT_RESPONSES = Object.freeze([
  { key: 'considering', name: 'Considering it' },
  { key: 'declined', name: 'Declined' },
  { key: 'accepted', name: 'Accepted' },
]);

export const CLIENT_RESPONSE_KEYS = Object.freeze(CLIENT_RESPONSES.map((r) => r.key));

function named(list, key) {
  return list.find((entry) => entry.key === key)?.name ?? null;
}

export function responsibilityName(key) {
  return named(RESPONSIBILITIES, key);
}

export function clientResponseName(key) {
  return named(CLIENT_RESPONSES, key);
}

const trimmed = (value) => {
  const out = String(value ?? '').trim();
  return out || null;
};

// What this client actually runs, as one line. The system record first,
// because it carries the console address and cannot go stale separately
// from the thing it names; the typed note after it, or instead of it for
// everything a client brought with them that is not in our list.
export function usingLine(evidence = null) {
  const system = trimmed(evidence?.systemName);
  const note = trimmed(evidence?.productNote);
  if (system && note) return `${system}, ${note}`;
  return system ?? note ?? null;
}

// Our house answer and theirs are not the same answer. A client on
// something other than what we normally sell is a fact a technician
// wants before they open the wrong console, not one to smooth over.
//
// Only ever true when both are known. An unanswered item is not a
// departure from anything.
export function offStandard(item = {}, evidence = null) {
  const ours = item.defaultSystemId ?? null;
  const theirs = evidence?.systemId ?? null;
  if (!ours || !theirs) return false;
  return String(ours) !== String(theirs);
}

// Whether anybody put it to the client, and what came back. Absent is
// not "they said no": an item nobody raised is an item nobody raised,
// and the two must never render the same.
export function toldThem(evidence = null) {
  const raisedOn = evidence?.raisedOn ?? null;
  if (!raisedOn) return { raised: false, response: null, said: 'Nobody has raised this with them.' };

  const response = evidence?.clientResponse ?? null;
  if (!response) {
    return {
      raised: true,
      response: null,
      said: `Raised with them on ${raisedOn}. They have not answered.`,
    };
  }
  const word = clientResponseName(response) ?? response;
  const on = evidence?.clientResponseOn ?? null;
  return {
    raised: true,
    response,
    said: `Raised on ${raisedOn}. ${word}${on ? ` on ${on}` : ''}.`,
  };
}

// The one worth a red mark on a report: it is not in place, and nobody
// has even told the client. Not a judgement about the client, a
// judgement about us.
export function unraisedGap(item = {}, answer = {}, evidence = null) {
  // Only the two states that say something is missing. Something nobody
  // has assessed is not an unraised gap but an unassessed item, which is
  // a different job, and lumping the two together would bury the real
  // ones under every blank row.
  if (answer.state !== 'not_in_place' && answer.state !== 'partial') return false;
  return !evidence?.raisedOn;
}

// Everything a person recorded, gathered for the screen so the drawing
// code asks one question instead of nine.
export function recordOf(item = {}, evidence = null, answer = {}) {
  return {
    using: usingLine(evidence),
    systemId: evidence?.systemId ?? null,
    systemUrl: evidence?.systemUrl ?? null,
    offStandard: offStandard(item, evidence),
    ourSystem: item.defaultSystemName ?? null,
    responsibility: evidence?.responsibility ?? null,
    responsibilityName: responsibilityName(evidence?.responsibility),
    responsibleNote: trimmed(evidence?.responsibleNote),
    coverage: trimmed(evidence?.coverage),
    whyNot: trimmed(evidence?.whyNot),
    told: toldThem(evidence),
    unraised: unraisedGap(item, answer, evidence),
    // Read off the standard rather than copied onto the item, so the two
    // cannot drift into giving a technician different instructions.
    standard: item.standardId
      ? {
        id: item.standardId,
        title: item.standardTitle ?? null,
        why: item.standardWhy ?? null,
        howToAssess: item.standardHowToAssess ?? null,
      }
      : null,
  };
}
