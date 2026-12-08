// Which of the boxes on an asset's field form a person actually filled
// in. Pure: no DOM, no network, so it can be tested without a browser.
//
// This is the rule that keeps "hand written beats imported" true now
// that an imported value is drawn in the box rather than in grey text
// underneath it.
//
// Glyn, 08/12/2026, on the Bourkes domain: "I see it is not updating the
// registrar. I would imagine that field on the domain would be updated,
// same with the auto renew and expires on."
//
// The record had been updated. The box was empty because it only ever
// held what somebody typed, which made a fully documented domain look
// like a blank one. Filling the box fixes that and moves the whole
// weight of the invariant onto this function: if it gets this wrong,
// pressing Save on a form nobody edited turns every one of the
// registrar's facts into a claim that a person typed it, and the next
// import will then refuse to correct them, because hand written wins.
//
// So the test is "did this change", not "is there something in it".

// drawn   key -> { shown, hadTyped }   what the form put in each box
// now     key -> string                what is in each box at save time
export function typedValues(drawn, now) {
  const out = {};
  for (const [key, value] of Object.entries(now ?? {})) {
    const was = (drawn instanceof Map ? drawn.get(key) : drawn?.[key]) ?? null;
    // A box the form filled from an import, still holding exactly what
    // the import put there, is not something this person has said. It is
    // left out, the server stores nothing for it, and the value goes on
    // being the vendor's.
    if (was && !was.hadTyped && value === was.shown) continue;
    out[key] = value;
  }
  return out;
}
