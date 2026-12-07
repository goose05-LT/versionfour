// Finding one system among a list of them, and filing the list.
//
// Glyn, 07/12/2026: "systems in admin need to be sorted alphabetically.
// Also grouped into type or the ability to filter by type or area."
//
// The list was ordered by a position number, which was set by the order
// things happened to be added and meant nothing to anybody reading it.
// Alphabetical is the order you can predict before you look, which is
// the only property that matters in a list you are scanning for a name.
//
// Here rather than in src/domain because the browser is what runs it,
// and the test imports this same file rather than a copy of it, the way
// finding.js and planWork.js are tested. Fourteen systems is a loop,
// not a query.
//
// The type vocabulary is not in here. It comes down with the list, from
// src/domain/systemTypes.js, so there is one copy of it and the browser
// is not the place a fifteenth type would have to be added as well.

const name = (system) => String(system?.name ?? '');

// Case insensitive and accent insensitive, so Unifi and unifi are one
// answer and the order does not depend on how somebody typed it.
export function byName(systems = []) {
  return [...systems].sort((a, b) => name(a).localeCompare(name(b), undefined, { sensitivity: 'base' }));
}

function chosen(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined && v !== '');
  if (value === null || value === undefined || value === '') return [];
  return [value];
}

// Within one filter the values are an or, between filters an and. The
// same rule the document finder uses, because two lists on one screen
// that answer a tick box differently is a screen nobody trusts.
//
// 'none' is a filter and not an absence, in both menus. Somebody looking
// for what nobody has classified yet is doing housekeeping, and that is
// most of what this screen is for on the day it ships.
export function filterSystems(systems = [], filter = {}) {
  const term = String(filter.q ?? '').trim().toLowerCase();
  const categories = chosen(filter.category);
  const teamIds = chosen(filter.teamId);
  const out = [];

  for (const system of systems) {
    // Retired is hidden unless asked for. A retired system is kept
    // because a standard that named it last year is still explained by
    // it, which is a different job from choosing a tool today.
    if (!filter.showRetired && system.retiredAt) continue;
    if (categories.length && !categories.includes(system.category ?? 'none')) continue;
    if (teamIds.length && !teamIds.includes(system.teamId ?? 'none')) continue;

    if (term) {
      const haystack = [system.name, system.vendor, system.purpose, system.teamName]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(term)) continue;
    }
    out.push(system);
  }
  return byName(out);
}

export function filtering(filter = {}) {
  return Boolean(String(filter.q ?? '').trim())
    || chosen(filter.category).length > 0
    || chosen(filter.teamId).length > 0;
}

// The counts beside each menu option, taken over everything rather than
// over what is left after the other filters. A count that changes as you
// click is a count you cannot use to decide where to click.
//
// Retired systems are counted here only when they are being shown, so
// the number on a menu and the number of rows behind it agree.
export function tallySystems(systems = [], { types = [], showRetired = false } = {}) {
  const visible = systems.filter((s) => showRetired || !s.retiredAt);
  const byType = new Map();
  const byTeam = new Map();

  for (const system of visible) {
    const key = system.category ?? 'none';
    if (!byType.has(key)) {
      byType.set(key, {
        value: key,
        name: key === 'none' ? 'Not said' : (types.find((t) => t.key === key)?.name ?? 'An unknown kind'),
        order: key === 'none'
          ? Number.MAX_SAFE_INTEGER
          : (types.findIndex((t) => t.key === key) < 0
            ? Number.MAX_SAFE_INTEGER - 1
            : types.findIndex((t) => t.key === key)),
        count: 0,
      });
    }
    byType.get(key).count += 1;

    const team = system.teamId ?? 'none';
    if (!byTeam.has(team)) {
      byTeam.set(team, {
        value: team,
        name: system.teamId ? (system.teamName ?? 'A team that has gone') : 'Not said',
        count: 0,
      });
    }
    byTeam.get(team).count += 1;
  }

  return {
    total: visible.length,
    retired: systems.filter((s) => s.retiredAt).length,
    types: [...byType.values()].sort((a, b) => a.order - b.order),
    teams: [...byTeam.values()].sort((a, b) => {
      // The unclassified pile last, the rest by name.
      if (a.value === 'none') return 1;
      if (b.value === 'none') return -1;
      return a.name.localeCompare(b.name);
    }),
  };
}

// Filed by type, in the order the vocabulary lists them, with whatever
// nobody has classified at the end. Rows inside a group stay in the
// order they arrived, which filterSystems has already made alphabetical.
export function groupByType(systems = [], types = []) {
  const groups = new Map();

  for (const system of systems) {
    const key = system.category ?? 'none';
    if (!groups.has(key)) {
      const at = types.findIndex((t) => t.key === key);
      groups.set(key, {
        key,
        name: key === 'none' ? 'Nobody has said what kind' : (types[at]?.name ?? 'An unknown kind'),
        order: key === 'none'
          ? Number.MAX_SAFE_INTEGER
          : (at < 0 ? Number.MAX_SAFE_INTEGER - 1 : at),
        systems: [],
      });
    }
    groups.get(key).systems.push(system);
  }

  return [...groups.values()].sort((a, b) => a.order - b.order);
}

// The line above the list. It says what is being shown and what is not,
// because "14 systems" on a screen with a filter on it is a lie by
// omission and the retired ones are hidden by default.
export function summarise(systems = [], filter = {}, shown = null) {
  if (!systems.length) return 'No systems yet.';

  const retired = systems.filter((s) => s.retiredAt).length;
  // What is in scope before any menu was touched, which is not the same
  // as how many rows exist.
  const scope = filter.showRetired ? systems.length : systems.length - retired;
  const count = shown === null ? scope : shown;

  const parts = [count === scope
    ? `${scope} system${scope === 1 ? '' : 's'}`
    : `${count} of ${scope} system${scope === 1 ? '' : 's'}`];
  if (retired) {
    parts.push(filter.showRetired
      ? `${retired} of them retired`
      : `${retired} retired and not shown`);
  }
  return `${parts.join(', ')}.`;
}
