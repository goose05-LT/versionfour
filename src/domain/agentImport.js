// Halo agents, matched to the people who already have a VersionFour account.
//
// Pure. No database, no network. The rules that decide whose team changes are
// the part most likely to be wrong and the part hardest to see going wrong in
// production, so they live here and are tested without mocks.
//
// Three rules shape all of it:
//
//   1. This never creates a user. Administrators pre-create accounts, and
//      signing in with a Lindentech account proves who you are rather than
//      deciding you should have one. A sync that could create accounts would
//      be just-in-time provisioning with a different name on it.
//   2. Hand written beats imported. A team an administrator chose is left
//      alone and the disagreement is reported, rather than Halo quietly
//      winning because it ran last.
//   3. A Halo team nobody has mapped yet and a Halo team deliberately mapped
//      to nothing are different facts, and neither of them is an error.

function trimmed(value) {
  if (typeof value !== 'string') return null;
  const out = value.trim();
  return out === '' ? null : out;
}

function lowered(value) {
  const out = trimmed(value);
  return out === null ? null : out.toLowerCase();
}

// One agent as Halo returns it, shaped down to what this feature uses.
//
// Field names checked against a live /Agent response on 22/11/2026:
//   email        the address, sometimes absent (the "Unassigned" agent)
//   ad           the Entra UPN Halo already holds. The join for a Microsoft
//                365 sync later, which is why it is carried now
//   team         one team name, the agent's primary. An agent can be in
//                several, in teams[], but a person has one accountable team
//                here, so the primary is what is read
//   isdisabled   true once somebody has left
export function normaliseAgent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number.parseInt(raw.id, 10);
  if (!Number.isFinite(id)) return null;

  const memberOf = [];
  if (Array.isArray(raw.teams)) {
    for (const row of raw.teams) {
      if (!row || row.is_inactive === true) continue;
      const name = trimmed(row.team_name);
      if (name && !memberOf.includes(name)) memberOf.push(name);
    }
  }

  return {
    haloAgentId: id,
    name: trimmed(raw.name),
    email: lowered(raw.email),
    upn: lowered(raw.ad),
    jobTitle: trimmed(raw.jobtitle),
    haloTeamName: trimmed(raw.team),
    memberOf,
    disabled: raw.isdisabled === true,
  };
}

// Agents with no id are dropped, and a repeated id keeps the first. Halo has
// one agent row with no email at all, which is its "Unassigned" placeholder
// rather than a person, so an agent without an address is kept here and
// reported by the match rather than silently skipped.
export function normaliseAgents(rows) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const agent = normaliseAgent(raw);
    if (!agent || seen.has(agent.haloAgentId)) continue;
    seen.add(agent.haloAgentId);
    out.push(agent);
  }
  return out;
}

// The Halo team names actually in use, derived from the agents rather than
// read from /Team. Halo's team endpoint answers with eleven teams while the
// agents between them name sixteen, so a mapping screen built on /Team would
// be missing the rows somebody needs most.
//
// Primary teams only, because the primary is the only one the sync reads. A
// Halo team that exists but is nobody's primary cannot change anybody's team
// here, and offering it to be mapped would imply otherwise.
// Agents who have left are not counted. Halo keeps them with the team they
// were on, including teams nobody is in any more: asking with disabled
// agents included turns sixteen live team names into twenty four, four of
// which are marked Retired in their own name. Offering those to be mapped
// would be offering a decision that cannot change anything.
export function haloTeamsInUse(agents) {
  const byKey = new Map();
  for (const agent of agents) {
    if (agent.disabled) continue;
    if (!agent.haloTeamName) continue;
    const key = agent.haloTeamName.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { name: agent.haloTeamName, agents: 0, sample: [] });
    }
    const row = byKey.get(key);
    row.agents += 1;
    if (row.sample.length < 3 && agent.name) row.sample.push(agent.name);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// A map keyed by the lowered Halo team name. `teamId: null` on a row that
// exists means mapped to nothing on purpose.
export function mapByName(mappings) {
  const out = new Map();
  for (const row of Array.isArray(mappings) ? mappings : []) {
    const key = lowered(row?.haloTeamName);
    if (key === null) continue;
    out.set(key, {
      teamId: row.teamId ?? null,
      // Ignored is a stronger statement than mapped to nothing: the
      // agents on that Halo team are not ours to look at, so they are
      // not matched, not counted and not listed.
      ignored: row.ignored === true,
      note: row.note ?? null,
    });
  }
  return out;
}

// Match on the address, then on the UPN Halo holds. Nothing matches on name:
// two people called the same thing is a real possibility and a wrong match
// here puts somebody on the wrong team.
function userForAgent(agent, byEmail) {
  if (agent.email && byEmail.has(agent.email)) return byEmail.get(agent.email);
  if (agent.upn && byEmail.has(agent.upn)) return byEmail.get(agent.upn);
  return null;
}

// What a sync would do, worked out without doing any of it. The apply path
// runs this again on the server rather than trusting a browser to hand back
// what it was shown.
//
// users: [{ id, name, email, teamId, teamSource, haloAgentId }]
// mappings: [{ haloTeamName, teamId }]
// teamNames: Map of team id to name, for readable output
export function planAgentSync(agents, users, mappings, teamNames = new Map()) {
  const map = mapByName(mappings);
  const byEmail = new Map();
  for (const user of users) {
    const email = lowered(user.email);
    if (email) byEmail.set(email, user);
  }

  const nameOf = (teamId) => (teamId === null || teamId === undefined
    ? null
    : (teamNames.get(teamId) ?? null));

  const changes = [];
  const conflicts = [];
  const unmapped = new Map();
  const mappedToNothing = [];
  const noTeamInHalo = [];
  const disabledInHalo = [];
  const agentsWithoutUser = [];
  const duplicates = [];
  const matchedUserIds = new Set();
  let leaversWithoutUser = 0;
  let unchanged = 0;

  // Agents who are still here go first. Halo keeps 53 disabled agents
  // alongside 37 live ones, and somebody who left and came back has two
  // records: the live one has to win, not whichever Halo returns first.
  const inOrder = [...agents].sort((a, b) => Number(a.disabled) - Number(b.disabled));

  // A Halo team somebody marked ignored. Its agents are dropped before
  // anything else looks at them: not matched, not counted, not listed.
  // Derbarl Internal IT is a client's own IT staff and has no business in
  // a list of Lindentech people.
  let ignoredAgents = 0;
  const ignoredTeams = new Set();

  for (const agent of inOrder) {
    const teamKey = agent.haloTeamName ? agent.haloTeamName.toLowerCase() : null;
    if (teamKey && map.get(teamKey)?.ignored) {
      ignoredAgents += 1;
      ignoredTeams.add(agent.haloTeamName);
      continue;
    }
    const user = userForAgent(agent, byEmail);
    if (!user) {
      // An agent who has left and has no account here is not a job. It is
      // the ordinary state of a Halo instance with years of history in it,
      // so it is counted rather than listed.
      if (agent.disabled) {
        leaversWithoutUser += 1;
        continue;
      }
      agentsWithoutUser.push({
        haloAgentId: agent.haloAgentId,
        name: agent.name,
        email: agent.email,
        haloTeamName: agent.haloTeamName,
        disabled: agent.disabled,
      });
      continue;
    }

    // A second agent record for somebody already matched. The first one won
    // because it is the live one, and this is said out loud rather than
    // quietly overwriting the link.
    if (matchedUserIds.has(user.id)) {
      duplicates.push({
        userId: user.id,
        name: user.name,
        email: user.email,
        haloAgentId: agent.haloAgentId,
        disabled: agent.disabled,
      });
      continue;
    }
    matchedUserIds.add(user.id);

    // Recorded against the user whether or not the team changes, because
    // what Halo says is worth knowing even when it loses.
    const record = {
      userId: user.id,
      name: user.name,
      email: user.email,
      haloAgentId: agent.haloAgentId,
      haloTeamName: agent.haloTeamName,
      haloUpn: agent.upn,
      jobTitle: agent.jobTitle,
    };

    // Somebody disabled in Halo who still has an account here. This is the
    // most useful line the sync produces, and it is a report rather than an
    // action because suspending an account is a decision.
    //
    // Their team is never read. A leaver's team record is whatever it was on
    // the day they went, and letting that set a live person's accountability
    // is how a stale fact becomes a current one.
    if (agent.disabled) {
      disabledInHalo.push({
        userId: user.id, name: user.name, email: user.email,
        haloTeamName: agent.haloTeamName,
      });
      changes.push({ ...record, teamId: user.teamId ?? null, setsTeam: false });
      continue;
    }

    if (!agent.haloTeamName) {
      noTeamInHalo.push(record);
      changes.push({ ...record, teamId: user.teamId ?? null, setsTeam: false });
      continue;
    }

    const key = agent.haloTeamName.toLowerCase();
    if (!map.has(key)) {
      if (!unmapped.has(key)) {
        unmapped.set(key, { name: agent.haloTeamName, people: [] });
      }
      unmapped.get(key).people.push(user.name);
      changes.push({ ...record, teamId: user.teamId ?? null, setsTeam: false });
      continue;
    }

    const target = map.get(key).teamId;
    if (target === null) {
      mappedToNothing.push(record);
      changes.push({ ...record, teamId: user.teamId ?? null, setsTeam: false });
      continue;
    }

    if ((user.teamId ?? null) === target) {
      unchanged += 1;
      changes.push({ ...record, teamId: target, setsTeam: false });
      continue;
    }

    // Hand written beats imported. The team stays, the disagreement is
    // reported, and Halo's answer is still recorded beside it.
    if (user.teamId && user.teamSource === 'hand') {
      conflicts.push({
        ...record,
        currentTeamId: user.teamId,
        currentTeamName: nameOf(user.teamId),
        haloTeamId: target,
        haloMapsTo: nameOf(target),
      });
      changes.push({ ...record, teamId: user.teamId, setsTeam: false });
      continue;
    }

    changes.push({
      ...record,
      teamId: target,
      setsTeam: true,
      from: nameOf(user.teamId ?? null),
      to: nameOf(target),
    });
  }

  const usersWithoutAgent = users
    .filter((user) => !matchedUserIds.has(user.id))
    .map((user) => ({ userId: user.id, name: user.name, email: user.email }));

  return {
    changes,
    willSet: changes.filter((c) => c.setsTeam),
    conflicts,
    unmappedTeams: [...unmapped.values()]
      .sort((a, b) => a.name.localeCompare(b.name)),
    mappedToNothing,
    noTeamInHalo,
    disabledInHalo,
    duplicates,
    agentsWithoutUser,
    // Counted, not listed: years of leavers is the ordinary state of a Halo
    // instance, and a list of them is noise sitting on top of the one list
    // that is a job.
    leaversWithoutUser,
    // Dropped before anything looked at them, because somebody said so.
    ignoredAgents,
    ignoredTeams: [...ignoredTeams].sort(),
    usersWithoutAgent,
    unchanged,
    matched: matchedUserIds.size,
  };
}

// One sentence for the run record and the screen. A count of zero is said
// out loud rather than left off, because "nothing changed" and "we did not
// look" are the two things this product must never render the same.
export function describeSync(plan) {
  const bits = [
    `${plan.matched} matched`,
    `${plan.willSet.length} team${plan.willSet.length === 1 ? '' : 's'} set`,
  ];
  if (plan.conflicts.length) bits.push(`${plan.conflicts.length} left alone, set by hand`);
  if (plan.unmappedTeams.length) {
    bits.push(`${plan.unmappedTeams.length} Halo team${plan.unmappedTeams.length === 1 ? '' : 's'} not mapped`);
  }
  if (plan.agentsWithoutUser.length) bits.push(`${plan.agentsWithoutUser.length} agents with no account here`);
  return bits.join(', ');
}
