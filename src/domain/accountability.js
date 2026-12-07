// Who is accountable, who is responsible, and in which system.
//
// Pure. No database, no network.
//
// The whole value of writing this down is the distinction, so the rules are
// here rather than spread across four screens that each nearly agree:
//
//   **Accountable** is one, and only one. If two are accountable, nobody is.
//   That is RACI's own rule and the reason the model is worth having at all.
//
//   **Responsible** can be several, because work gets shared. The quarterly
//   security review is the TAM's to deliver and the Security team's to do.
//
//   The same team is often both, and that is not a mistake. The monthly
//   managed services report is the TAM's on both counts, and saying so is
//   more useful than leaving one of them blank.

//   **Consulted** is asked before, and that is two way. **Informed** is
//   told after, and that is one way. They carry no rule of their own,
//   which is why they came later, and the distinction is still worth
//   keeping: consulted is a conversation somebody has to make time for.
//
// In RACI's own order, which is the order every screen draws them in.
export const KINDS = ['responsible', 'accountable', 'consulted', 'informed'];

// The two with a rule, and the two without. A screen that is chasing gaps
// cares about the first pair, because a thing nobody is accountable for is
// a problem and a thing nobody is informed about usually is not.
export const DECIDING_KINDS = ['responsible', 'accountable'];

export const KIND_MEANING = Object.freeze({
  responsible: 'Does the work.',
  accountable: 'Answers for it. There is exactly one.',
  consulted: 'Asked before it happens. Two way.',
  informed: 'Told after it happens. One way.',
});

export const KIND_LETTER = Object.freeze({
  responsible: 'R', accountable: 'A', consulted: 'C', informed: 'I',
});

export const SUBJECTS = [
  'plan_feature',
  'standard',
  'process_template',
  'process_template_step',
  'onboarding_template_step',
  'client',
];

// Three ways to name somebody, and they are different answers rather than
// three spellings of one. A team says whose area this is. A role says whose
// job it is: Technical Account Manager is a role, Service Desk is a team. A
// person says this one, by name, which is the narrowest and the most
// fragile, because people change and the work does not.
export function whoKind(entry) {
  if (!entry) return null;
  if (entry.userId) return 'person';
  if (entry.roleId) return 'role';
  if (entry.teamId) return 'team';
  return null;
}

// Whoever the row names, however it names them. Exported because the RACI
// register has to print the same name this file sorts by, and two spellings
// of one person is how a table stops being readable.
export function nameOf(entry) {
  if (!entry) return 'nobody';
  return entry.userName ?? entry.roleName ?? entry.teamName
    ?? 'somebody who no longer exists';
}

function label(entry) {
  return nameOf(entry);
}

// Sort so a screen reads the same way every time: teams, then roles, then
// named people, alphabetically within each. Nobody should have to wonder why
// the order changed.
const RANK = { team: 0, role: 1, person: 2 };

function order(a, b) {
  const aRank = RANK[whoKind(a)] ?? 3;
  const bRank = RANK[whoKind(b)] ?? 3;
  return aRank - bRank || label(a).localeCompare(label(b));
}

// What a subject's row of responsibilities actually says.
export function resolve(entries = []) {
  const live = entries.filter((e) => e && !e.deletedAt);
  const accountable = live.filter((e) => e.kind === 'accountable').sort(order);
  const responsible = live.filter((e) => e.kind === 'responsible').sort(order);
  const consulted = live.filter((e) => e.kind === 'consulted').sort(order);
  const informed = live.filter((e) => e.kind === 'informed').sort(order);

  return {
    accountable: accountable[0] ?? null,
    responsible,
    // No rule on these two, so they are plain lists. Empty means nobody
    // has been named, which on these two is often the right answer and
    // is never reported as a gap.
    consulted,
    informed,
    // More than one accountable should be impossible, because the database
    // refuses it. If it ever happens the screen says so rather than quietly
    // showing the first.
    conflict: accountable.length > 1 ? accountable : null,
    // Both halves matter and an empty one is not the same as the other
    // covering it.
    hasAccountable: accountable.length > 0,
    hasResponsible: responsible.length > 0,
    hasConsulted: consulted.length > 0,
    hasInformed: informed.length > 0,
    // The usual and perfectly correct case: one team owns it end to end.
    sameTeamBoth: Boolean(
      accountable[0]?.teamId
      && responsible.some((r) => String(r.teamId) === String(accountable[0].teamId)),
    ),
  };
}

// One line for a list, where there is no room for two columns.
export function describe(entries = []) {
  const { accountable, responsible, hasAccountable, hasResponsible } = resolve(entries);

  if (!hasAccountable && !hasResponsible) return 'Nobody named';
  if (!hasAccountable) {
    return `${responsible.map(label).join(', ')} responsible, nobody accountable`;
  }
  if (!hasResponsible) {
    return `${label(accountable)} accountable, nobody responsible`;
  }

  const names = responsible.map(label);
  if (names.length === 1 && names[0] === label(accountable)) {
    return `${label(accountable)}, accountable and responsible`;
  }
  return `${label(accountable)} accountable, ${names.join(' and ')} responsible`;
}

// What is missing, for a screen that wants to chase it. Deliberately two
// separate facts: a thing with a responsible team and nobody accountable is
// a different problem from one with neither.
export function gaps(entries = []) {
  const { hasAccountable, hasResponsible } = resolve(entries);
  const missing = [];
  if (!hasAccountable) missing.push('accountable');
  if (!hasResponsible) missing.push('responsible');
  return missing;
}

// Across many subjects at once, for a count on a screen.
export function summarise(bySubject = new Map()) {
  let named = 0;
  let noAccountable = 0;
  let noResponsible = 0;
  let nobody = 0;

  for (const entries of bySubject.values()) {
    const { hasAccountable, hasResponsible } = resolve(entries);
    if (hasAccountable && hasResponsible) named += 1;
    else if (!hasAccountable && !hasResponsible) nobody += 1;
    else {
      if (!hasAccountable) noAccountable += 1;
      if (!hasResponsible) noResponsible += 1;
    }
  }

  return {
    total: bySubject.size, named, noAccountable, noResponsible, nobody,
  };
}

// --- what a change would mean -----------------------------------------------

// Setting accountable replaces whoever held it, because there is only ever
// one. Saying so before the change beats discovering it after.
export function accountableChange(entries = [], next) {
  const { accountable } = resolve(entries);
  const nextLabel = next?.userName ?? next?.roleName ?? next?.teamName ?? 'nobody';

  if (!accountable) return { replaces: null, text: `${nextLabel} becomes accountable.` };
  if (String(accountable.teamId ?? '') === String(next?.teamId ?? '')
      && String(accountable.roleId ?? '') === String(next?.roleId ?? '')
      && String(accountable.userId ?? '') === String(next?.userId ?? '')) {
    return { replaces: null, text: `${nextLabel} is already accountable.` };
  }
  return {
    replaces: accountable,
    text: `${nextLabel} becomes accountable, replacing ${label(accountable)}. Only one can be.`,
  };
}

// --- systems ----------------------------------------------------------------

// The tools the work happens in, in a stable order, with the purpose beside
// each because the same system means different things in different places:
// Huntress is where EDR is implemented, and it is also the evidence for the
// managed EDR standard.
export function resolveSystems(links = [], systems = []) {
  const byId = new Map(systems.map((s) => [String(s.id), s]));

  return links
    .filter((l) => l && !l.deletedAt)
    .map((link) => {
      const system = byId.get(String(link.systemId));
      return {
        id: link.id,
        systemId: link.systemId,
        name: system?.name ?? link.systemName ?? 'a system that no longer exists',
        vendor: system?.vendor ?? link.vendor ?? null,
        url: system?.url ?? link.url ?? null,
        retired: Boolean(system?.retiredAt),
        // What it is used for here, falling back to what the system is for
        // generally. Never invented.
        purpose: link.purpose ?? system?.purpose ?? null,
        purposeIsGeneral: !link.purpose && Boolean(system?.purpose),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function describeSystems(resolved = []) {
  if (!resolved.length) return 'No system named';
  return resolved.map((s) => s.name).join(', ');
}
