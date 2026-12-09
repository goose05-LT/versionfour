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

// The positions a client has, whose occupant is recorded on the client
// rather than here. Glyn, 09/12/2026: "I also need to add options for the
// clients account manager... So, i should say TAM is accountable etc."
//
// A position is not a role. A role is a job somebody holds across the firm
// and the same holder answers for every client. A position is per client:
// the account manager of Bourkes is not the account manager of anybody
// else, so "the account manager is accountable for the monthly report" is
// one row that resolves to sixty different people.
//
// Both of these are columns on clients already, set by hand or, for the
// account manager, imported from Halo.
export const RELATIONS = Object.freeze([
  {
    key: 'account_manager',
    name: 'Account manager',
    long: "The client's account manager",
    meaning: 'Owns the relationship. Comes from Halo where Halo names one.',
  },
  {
    key: 'tam',
    name: 'TAM',
    long: "The client's Technical Account Manager",
    meaning: 'Owns the technical outcome. Typed here: Halo has no field for it.',
  },
]);

const RELATION_BY_KEY = new Map(RELATIONS.map((r) => [r.key, r]));

export function isRelation(key) {
  return RELATION_BY_KEY.has(key);
}

export function relationName(key) {
  return RELATION_BY_KEY.get(key)?.name ?? key;
}

// Five ways to name somebody, and they are different answers rather than
// five spellings of one. A team says whose area this is. A role says whose
// job it is: Patching Coordinator is a role, Service Desk is a team. A
// person says this one, by name, which is the narrowest and the most
// fragile, because people change and the work does not. A position says
// whoever holds that slot for the client in hand, and a system owner says
// whoever answers for that tool: both of those are recorded elsewhere and
// change without anybody opening this screen, which is the whole point of
// naming them this way rather than writing today's holder down.
export function whoKind(entry) {
  if (!entry) return null;
  if (entry.userId) return 'person';
  if (entry.roleId) return 'role';
  if (entry.teamId) return 'team';
  if (entry.relation) return 'position';
  if (entry.systemOwnerId) return 'system';
  return null;
}

// Whoever the row names, however it names them. Exported because the RACI
// register has to print the same name this file sorts by, and two spellings
// of one person is how a table stops being readable.
//
// A position and a system owner are named by the slot, not by today's
// occupant. "Account manager" is the party; who that is right now is
// holderOf, drawn beside it, because the slot is what was agreed and the
// occupant is what happens to be true this morning.
export function nameOf(entry) {
  if (!entry) return 'nobody';
  if (entry.userName) return entry.userName;
  if (entry.roleName) return entry.roleName;
  if (entry.teamName) return entry.teamName;
  if (entry.relation) return relationName(entry.relation);
  if (entry.systemOwnerId) {
    return entry.systemName
      ? `Owner of ${entry.systemName}`
      : 'Owner of a system that no longer exists';
  }
  return 'somebody who no longer exists';
}

// Who holds that slot right now, where the question has an answer. Null is
// three different facts and the screen has to tell them apart, so this
// returns null and the caller reads whoKind and the subject to say which:
//
//   a team, a role or a person   the slot is the answer, there is no holder
//   a position, no client        "whoever that is for the client in hand"
//   a position, nobody set       nobody holds it, and that is a gap
export function holderOf(entry) {
  if (!entry) return null;
  if (entry.relation) return entry.relationUserName ?? null;
  if (entry.systemOwnerId) return entry.ownerUserName ?? null;
  return null;
}

function label(entry) {
  return nameOf(entry);
}

// Sort so a screen reads the same way every time: teams, then roles, then
// named people, alphabetically within each. Nobody should have to wonder why
// the order changed.
// Teams, then roles, then positions, then system owners, then named
// people. Durability order: a team outlasts a role, a role outlasts
// whoever holds a slot today, and a named person is the most fragile of
// the lot.
const RANK = {
  team: 0, role: 1, position: 2, system: 3, person: 4,
};

function order(a, b) {
  const aRank = RANK[whoKind(a)] ?? 9;
  const bRank = RANK[whoKind(b)] ?? 9;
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
  const nextLabel = next && whoKind(next) ? nameOf(next) : 'nobody';

  if (!accountable) return { replaces: null, text: `${nextLabel} becomes accountable.` };
  if (String(accountable.teamId ?? '') === String(next?.teamId ?? '')
      && String(accountable.roleId ?? '') === String(next?.roleId ?? '')
      && String(accountable.userId ?? '') === String(next?.userId ?? '')
      && String(accountable.relation ?? '') === String(next?.relation ?? '')
      && String(accountable.systemOwnerId ?? '') === String(next?.systemOwnerId ?? '')) {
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
