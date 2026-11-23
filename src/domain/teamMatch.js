// Suggesting which of our teams a Halo team means.
//
// Pure. No database, no network.
//
// Same shape as the asset type map in domain/assetTypes.js, and for the
// same reason: fourteen Halo names against a short list of ours is a lot
// of identical decisions, and most of them are obvious. A suggestion is a
// prompt, never an answer. Nothing here decides anything; it offers, and
// somebody confirms.

// Halo's team names carry three kinds of noise that say nothing about
// which team it is:
//
//   "Lindentech - Service Desk"   the department prefix
//   "Service Desk | Level 2"      the tier
//   "Red Team - Level 1 (Retired)" the retirement marker
//
// Stripped for comparison only. The name somebody sees is never changed.
export function normaliseTeamName(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\(retired\)/g, ' ')
    .replace(/^lindentech\s*[-|]\s*/, '')
    // Everything after a pipe or " - " is a tier rather than a team.
    .replace(/\s*\|.*$/, '')
    .replace(/\s+-\s+level\s*\d+.*$/, '')
    .replace(/\s+level\s*\d+.*$/, '')
    .replace(/\s+leaders?$/, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

// Halo names whose meaning is not in the words. Written down rather than
// guessed, because each one is a decision somebody took once.
export const KNOWN = Object.freeze({
  triage: 'service desk',
  'service desk leaders': 'service desk',
  automations: 'engineer',
  developers: 'engineer',
  solutions: 'engineer',
  finance: 'billing',
  accounts: 'billing',
});

// Halo teams nobody should be offered a match for, with why, so the screen
// says it rather than looking as though the rules missed them.
export const DELIBERATELY_UNSUGGESTED = Object.freeze({
  all: 'Halo\'s own catch all, so it carries no meaning to map',
  'derbarl internal it': 'a client\'s own IT staff rather than Lindentech, so this is a decision about whether they belong here at all',
  administration: 'covers management, accounts and reception, which are different teams here',
});

// Suggests one of our teams for one Halo team name. Returns a team id and
// why, or null and why not. Never decides.
export function suggestTeam(haloName, teams = []) {
  const raw = String(haloName ?? '').trim();
  if (raw === '') return { teamId: null, reason: 'the Halo team has no name' };

  const target = normaliseTeamName(raw);
  if (target === '') return { teamId: null, reason: 'the name is only a tier, with no team in it' };

  if (Object.prototype.hasOwnProperty.call(DELIBERATELY_UNSUGGESTED, target)) {
    return { teamId: null, reason: DELIBERATELY_UNSUGGESTED[target], deliberate: true };
  }

  const byName = new Map(teams.map((t) => [normaliseTeamName(t.name), t]));

  // The name matches one of ours, which is the case Glyn asked for.
  const direct = byName.get(target);
  if (direct) {
    return {
      teamId: direct.id,
      reason: target === raw.toLowerCase()
        ? `the name matches "${direct.name}"`
        : `"${raw}" is "${target}" with the tier taken off, which matches "${direct.name}"`,
    };
  }

  const known = KNOWN[target];
  if (known && byName.has(known)) {
    const match = byName.get(known);
    return { teamId: match.id, reason: `"${raw}" is how Lindentech says "${match.name}"` };
  }

  return { teamId: null, reason: 'no team here is called anything like this, so somebody has to decide' };
}

// The whole mapping screen's payload: every Halo team in use, what it is
// mapped to now, and what would be suggested if it is not.
export function buildTeamMapView(haloTeams = [], mappings = [], teams = []) {
  const byName = new Map(
    mappings.map((m) => [String(m.haloTeamName ?? '').toLowerCase(), m]),
  );

  return haloTeams.map((row) => {
    const existing = byName.get(String(row.name).toLowerCase());
    const suggestion = existing ? null : suggestTeam(row.name, teams);
    const suggested = suggestion?.teamId
      ? teams.find((t) => t.id === suggestion.teamId) ?? null
      : null;

    return {
      ...row,
      // Four states, kept apart: nobody has decided, mapped, deliberately
      // mapped to nothing, and ignored outright.
      decided: Boolean(existing),
      mappingId: existing?.id ?? null,
      teamId: existing?.teamId ?? null,
      teamName: existing?.teamName ?? null,
      ignored: existing?.ignored === true,
      suggestedTeamId: suggested?.id ?? null,
      suggestedTeamName: suggested?.name ?? null,
      suggestionReason: suggestion?.reason ?? null,
      deliberatelyUnsuggested: Boolean(suggestion?.deliberate),
    };
  });
}

// What the screen says at the top, and what "accept all" would do.
export function summariseTeamMap(rows = []) {
  const undecided = rows.filter((r) => !r.decided);
  return {
    total: rows.length,
    decided: rows.filter((r) => r.decided).length,
    undecided: undecided.length,
    mapped: rows.filter((r) => r.decided && r.teamId).length,
    toNothing: rows.filter((r) => r.decided && !r.teamId && !r.ignored).length,
    ignored: rows.filter((r) => r.ignored).length,
    // Only the ones with something to accept. A suggestion of "nobody has
    // to decide this" is not an offer.
    suggestionsWaiting: undecided.filter((r) => r.suggestedTeamId).length,
  };
}
