// A standard a system can answer. Pure: no database, no network.
//
// A standard links to a SIGNAL, and a signal is something a system
// has declared it can measure. The catalogue is here rather than in
// configuration because reading a value out of a stored reading is
// code, and code is where it can be tested.
//
// Adding an integration adds signals to this file. It does not touch
// the standards machinery, the same way adding a connector is a
// registry line and adding a vendor product is a catalogue row.
//
// Nothing here decides anything. It produces a SUGGESTION, and a
// person confirms the rating: that was the shape migration 010 built
// and it is not being changed. Glyn, 25/11/2026, asked whether a
// measured standard could answer itself and said no, always confirm.

export const RATINGS = Object.freeze(['satisfactory', 'needs_attention', 'at_risk']);

// Only signals something actually stores a reading for. A signal
// nothing can read would let somebody point a standard at it and get
// permanent silence, which looks identical to a broken sync.
//
// `read` is given every reading we hold for one client, keyed by
// source, and returns the measurement or null. Null is "nobody has
// read this", and it never becomes a rating.
export const SIGNALS = Object.freeze([
  {
    source: 'huntress',
    key: 'edrActive',
    name: 'EDR is running',
    type: 'boolean',
    about: 'Huntress lists EDR among the products active for the client.',
    read: (r) => {
      const products = r.huntress?.products;
      return Array.isArray(products) ? products.includes('edr') : null;
    },
  },
  {
    source: 'huntress',
    key: 'agentsWithoutEdr',
    name: 'Machines with no EDR installed',
    type: 'number',
    unit: 'machines',
    higherIsBetter: false,
    about: 'Machines Huntress has an agent on where EDR is not installed.',
    read: (r) => {
      const agents = r.huntress?.agents;
      if (!Array.isArray(agents)) return null;
      return agents.filter((a) => a.edrInstalled === false).length;
    },
  },
  {
    source: 'huntress',
    key: 'quietAgents',
    name: 'Machines not calling home',
    type: 'number',
    unit: 'machines',
    higherIsBetter: false,
    // Seven days is OUR threshold, not Huntress's. The screen says so
    // wherever this is offered.
    about: 'Machines that have not contacted Huntress in seven days or more. Seven days is our threshold, not theirs.',
    read: (r) => {
      const agents = r.huntress?.agents;
      if (!Array.isArray(agents)) return null;
      return agents.filter((a) => a.quiet === true).length;
    },
  },
  {
    source: 'huntress',
    key: 'satLearners',
    name: 'People enrolled in security awareness training',
    type: 'number',
    unit: 'people',
    higherIsBetter: true,
    about: 'Learners Huntress reports for the client.',
    read: (r) => r.huntress?.satLearnerCount ?? null,
  },
  {
    source: 'easydmarc',
    key: 'allSendingEnforced',
    name: 'Every sending domain is at enforcement',
    type: 'boolean',
    about: 'Every domain the client sends from is published at quarantine or reject.',
    read: (r) => {
      const d = r.easydmarc;
      if (!d || d.sendingTotal === null || d.sendingTotal === undefined) return null;
      // No sending domains at all is not "every one is enforced". It
      // is nothing to be enforced, and saying yes would be a lie by
      // vacuous truth.
      if (d.sendingTotal === 0) return null;
      const enforcing = (d.rejectCount ?? 0) + (d.quarantineCount ?? 0);
      return enforcing === d.sendingTotal;
    },
  },
  {
    source: 'easydmarc',
    key: 'sendingDomainsNotEnforced',
    name: 'Sending domains below enforcement',
    type: 'number',
    unit: 'domains',
    higherIsBetter: false,
    about: 'Domains the client sends from that are not at quarantine or reject.',
    read: (r) => {
      const d = r.easydmarc;
      if (!d || d.sendingTotal === null || d.sendingTotal === undefined) return null;
      const enforcing = (d.rejectCount ?? 0) + (d.quarantineCount ?? 0);
      return d.sendingTotal - enforcing;
    },
  },
  {
    source: 'easydmarc',
    key: 'dmarcCompliance',
    name: 'Mail passing DMARC',
    type: 'number',
    unit: '%',
    higherIsBetter: true,
    about: 'EasyDMARC\'s own compliance figure, over the window it was measured in.',
    read: (r) => r.easydmarc?.overallCompliance ?? null,
  },
]);

export function signalFor(source, key) {
  return SIGNALS.find((s) => s.source === source && s.key === key) ?? null;
}

export function signalsForSource(source) {
  return SIGNALS.filter((s) => s.source === source);
}

// --- the rule -------------------------------------------------------------
//
// One shape per signal type, and never a script. Two thresholds for a
// number, because a standard has three ratings and one comparison
// gives two.

function isRating(value) {
  return RATINGS.includes(value);
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Is this rule usable with this signal. Checked before it is stored,
// so a rule that could never produce a rating is refused at the point
// somebody writes it rather than going quiet at 3am.
export function validateRule(signal, rule) {
  if (!signal) return 'That is not a signal this reads.';
  if (!rule || typeof rule !== 'object') return 'A rule is needed.';

  if (signal.type === 'boolean') {
    if (!isRating(rule.whenTrue)) return 'Say which rating applies when it is true.';
    if (!isRating(rule.whenFalse)) return 'Say which rating applies when it is false.';
    return null;
  }

  if (signal.type === 'number') {
    const above = num(rule.satisfactoryAtOrAbove);
    const aboveWarn = num(rule.needsAttentionAtOrAbove);
    const below = num(rule.satisfactoryAtOrBelow);
    const belowWarn = num(rule.needsAttentionAtOrBelow);

    const hasAbove = above !== null;
    const hasBelow = below !== null;
    if (hasAbove === hasBelow) {
      return 'Say either what counts as satisfactory at or above, or at or below, and not both.';
    }
    if (hasAbove) {
      if (aboveWarn === null) return 'Say what counts as needing attention at or above.';
      // Satisfactory has to be the harder of the two, or every
      // reading lands in the same band and the middle rating is
      // unreachable.
      if (aboveWarn > above) return 'Needs attention has to be at or below the satisfactory mark.';
    } else {
      if (belowWarn === null) return 'Say what counts as needing attention at or below.';
      if (belowWarn < below) return 'Needs attention has to be at or above the satisfactory mark.';
    }
    return null;
  }

  return `Nothing here knows how to make a rule for a ${signal.type}.`;
}

// Turn a measurement into a suggested rating, or null.
//
// Null is returned for anything that is not a measurement: no
// reading, the client not joined, the sync never run. A missing
// reading is NOT at risk, however tempting the comparison is, and
// this is the line the whole design turns on because null is less
// than fifty in every language anybody would reach for.
export function applyRule(signal, rule, value) {
  if (!signal) return null;
  if (value === null || value === undefined) return null;
  if (validateRule(signal, rule) !== null) return null;

  if (signal.type === 'boolean') {
    if (value !== true && value !== false) return null;
    return value ? rule.whenTrue : rule.whenFalse;
  }

  const n = num(value);
  if (n === null) return null;

  const above = num(rule.satisfactoryAtOrAbove);
  if (above !== null) {
    if (n >= above) return 'satisfactory';
    return n >= num(rule.needsAttentionAtOrAbove) ? 'needs_attention' : 'at_risk';
  }

  const below = num(rule.satisfactoryAtOrBelow);
  if (n <= below) return 'satisfactory';
  return n <= num(rule.needsAttentionAtOrBelow) ? 'needs_attention' : 'at_risk';
}

// How a reading reads to a person. The suggestion has to be checkable
// without opening the vendor, so it says the measurement, the
// threshold and where it came from, rather than "passed".
export function describeRule(signal, rule) {
  if (!signal || validateRule(signal, rule) !== null) return null;
  if (signal.type === 'boolean') {
    return `true is ${rule.whenTrue.replace('_', ' ')}, false is ${rule.whenFalse.replace('_', ' ')}`;
  }
  const above = num(rule.satisfactoryAtOrAbove);
  if (above !== null) {
    return `${above}${signal.unit === '%' ? '%' : ''} or more is satisfactory, ${num(rule.needsAttentionAtOrAbove)} or more needs attention`;
  }
  const below = num(rule.satisfactoryAtOrBelow);
  return `${below} or fewer is satisfactory, ${num(rule.needsAttentionAtOrBelow)} or fewer needs attention`;
}

function describeValue(signal, value) {
  if (signal.type === 'boolean') return value ? 'yes' : 'no';
  if (signal.unit === '%') return `${value}%`;
  return signal.unit ? `${value} ${signal.unit}` : String(value);
}

// --- what the assessment is given -----------------------------------------

// standards  the resolved standards for this client, each with id and
//            the signal mapped to it, if any
// readings   every reading held for this client, keyed by source
// readAt     when each source was last read, keyed by source
//
// Returns one suggestion per standard that could be measured. A
// standard with no signal, or a signal with no reading, produces
// nothing at all rather than a suggestion saying nothing.
export function suggestFromSignals({ standards = [], readings = {}, readAt = {} } = {}) {
  const out = [];

  for (const standard of standards) {
    const mapped = standard.signal ?? null;
    if (!mapped) continue;

    const signal = signalFor(mapped.source, mapped.signalKey);
    if (!signal) continue;

    let value = null;
    try {
      value = signal.read(readings);
    } catch {
      // A reading shaped differently from what the signal expects is
      // a reason to say nothing, not to take the assessment down.
      value = null;
    }

    const rating = applyRule(signal, mapped.rule, value);
    if (!rating) continue;

    const when = readAt[signal.source] ?? null;
    out.push({
      standardId: standard.id ?? standard.standardId,
      suggestedRating: rating,
      suggestedReason: `${signal.name}: ${describeValue(signal, value)}, read from ${sourceLabel(signal.source)}${when ? ` on ${when}` : ''}. The standard asks for ${describeRule(signal, mapped.rule)}. Confirm it.`,
      // Frozen onto the item, so a later change of threshold does not
      // rewrite what this assessment said.
      suggestedSignal: {
        source: signal.source,
        signalKey: signal.key,
        value,
        readAt: when,
        rule: mapped.rule,
      },
    });
  }

  return out;
}

const SOURCE_LABEL = Object.freeze({
  huntress: 'Huntress',
  easydmarc: 'EasyDMARC',
  inforcer: 'Inforcer',
});

export function sourceLabel(source) {
  return SOURCE_LABEL[source] ?? source;
}

// A measurement beats an entitlement. Being on a plan that includes
// EDR and Huntress reporting 42 agents are not the same quality of
// evidence, so where both suggest, the measured one wins.
export function mergeSuggestions(fromPlan = [], fromSignals = []) {
  const bySignal = new Map(fromSignals.map((s) => [String(s.standardId), s]));
  const merged = [...fromSignals];
  for (const suggestion of fromPlan) {
    if (bySignal.has(String(suggestion.standardId))) continue;
    merged.push(suggestion);
  }
  return merged;
}
