// How often a plan delivers an inclusion.
//
// Pure, so the names are typed once and the route hands them to the screen
// rather than the screen keeping its own copy that drifts.
//
// Four, because four is what Lindentech sells: Glyn, 07/12/2026, "Monthly,
// quarterly, 6monthl yearly". Continuous and on-event will probably join
// them when the datasheet lands, and both are additions rather than
// changes.

export const CADENCES = Object.freeze([
  Object.freeze({ key: 'monthly', name: 'Monthly', perYear: 12 }),
  Object.freeze({ key: 'quarterly', name: 'Quarterly', perYear: 4 }),
  Object.freeze({ key: 'six_monthly', name: 'Six monthly', perYear: 2 }),
  Object.freeze({ key: 'yearly', name: 'Yearly', perYear: 1 }),
]);

export const CADENCE_KEYS = Object.freeze(CADENCES.map((c) => c.key));

export function isCadence(key) {
  return CADENCE_KEYS.includes(key);
}

// 'not said' rather than an empty string, because a cell with no cadence is
// a cell nobody has answered, and that reads differently from a cell
// answered with nothing.
export function cadenceName(key) {
  if (key === null || key === undefined || key === '') return 'not said';
  return CADENCES.find((c) => c.key === key)?.name ?? 'an unknown period';
}

// Most often first, so a row of cadences across three plans reads in the
// order the plans climb.
export function cadenceOrder(key) {
  const at = CADENCES.findIndex((c) => c.key === key);
  return at < 0 ? CADENCES.length : at;
}

// How many times a year, for the datasheet's "is it in date" sums. Null for
// anything that has not been said, so a caller has to decide rather than
// quietly treating silence as once.
export function timesPerYear(key) {
  return CADENCES.find((c) => c.key === key)?.perYear ?? null;
}
