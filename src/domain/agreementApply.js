// What an import is allowed to do to a client who already has a plan.
//
// Pure. No database, no network. The rule it enforces is the one in
// CLAUDE.md, and it is the rule most likely to be quietly broken by a
// convenience later, so it lives somewhere it can be read on its own:
//
//   "Hand written beats imported, and imported never silently overwrites
//    it. If a technician typed something and an import disagrees, that
//    raises a conflict for a person to resolve. It does not win by being
//    newer."
//
// The bug this exists to stop is subtler than an overwrite. The bulk add
// skips a client already on *that* plan, so an import never replaces
// anything. What it does instead is add a second plan beside the first, and
// a client sitting on both MSP Complete and Legacy Premium is worse than
// either, because now nobody knows which one we are delivering.
//
// So: a client who holds any live plan other than the one suggested is left
// exactly as they are, and the suggestion is reported as a conflict for a
// person to settle. Imported or hand set, the answer is the same. The source
// is carried through only so the screen can say which kind it was.

export function splitOutClientsWithAPlan(wanted = [], held = []) {
  const heldByClient = new Map();
  for (const row of held) {
    const key = String(row.clientId);
    if (!heldByClient.has(key)) heldByClient.set(key, []);
    heldByClient.get(key).push(row);
  }

  const conflicts = [];
  const toAdd = wanted.map(({ planId, clientIds = [] }) => ({
    planId,
    clientIds: clientIds.filter((clientId) => {
      const rows = heldByClient.get(String(clientId)) ?? [];
      const clash = rows.filter((row) => String(row.planId) !== String(planId));
      if (!clash.length) return true;
      for (const row of clash) {
        conflicts.push({
          clientId: row.clientId,
          clientName: row.clientName ?? null,
          onPlanId: row.planId,
          onPlanName: row.planName ?? null,
          onPlanSource: row.source ?? null,
          suggestedPlanId: planId,
        });
      }
      return false;
    }),
  }));

  conflicts.sort((a, b) => String(a.clientName ?? '').localeCompare(String(b.clientName ?? '')));
  return { toAdd, conflicts };
}
