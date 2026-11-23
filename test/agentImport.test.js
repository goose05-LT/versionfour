import assert from 'node:assert/strict';
import test from 'node:test';

import {
  normaliseAgent,
  normaliseAgents,
  haloTeamsInUse,
  mapByName,
  planAgentSync,
  describeSync,
} from '../src/domain/agentImport.js';

// The shape of a real /Agent row, checked against Halo on 22/11/2026 and cut
// down to the fields this feature reads.
const RAW = {
  id: 3,
  name: 'Glyn Wilks',
  team: 'Administration',
  isdisabled: false,
  email: 'Glyn@lindentech.com.au',
  ad: 'glyn@lindentech.com.au',
  jobtitle: 'General Manager',
  teams: [
    { team_id: 10, team_name: 'Administration', is_inactive: false },
    { team_id: 10, team_name: 'Administration', is_inactive: false },
    { team_id: 11, team_name: 'Finance', is_inactive: false },
    { team_id: 99, team_name: 'An old one', is_inactive: true },
  ],
};

const TEAM_NAMES = new Map([
  ['team-sd', 'Service Desk'],
  ['team-sec', 'Security'],
  ['team-eng', 'Engineer'],
]);

function user(over = {}) {
  return {
    id: 'u1',
    name: 'Glyn Wilks',
    email: 'glyn@lindentech.com.au',
    teamId: null,
    teamSource: 'hand',
    haloAgentId: null,
    ...over,
  };
}

function agent(over = {}) {
  return normaliseAgent({ ...RAW, ...over });
}

test('an agent is shaped down, and the address is matched case insensitively', () => {
  const shaped = normaliseAgent(RAW);
  assert.equal(shaped.haloAgentId, 3);
  assert.equal(shaped.email, 'glyn@lindentech.com.au');
  assert.equal(shaped.upn, 'glyn@lindentech.com.au');
  assert.equal(shaped.haloTeamName, 'Administration');
  assert.equal(shaped.jobTitle, 'General Manager');
  assert.equal(shaped.disabled, false);
  // Memberships are deduped, and an inactive one is not a membership.
  assert.deepEqual(shaped.memberOf, ['Administration', 'Finance']);
});

test('an agent with no team is not an agent with a blank team', () => {
  assert.equal(agent({ team: null }).haloTeamName, null);
  assert.equal(agent({ team: '   ' }).haloTeamName, null);
});

test('rows with no usable id are dropped and a repeated id keeps the first', () => {
  const agents = normaliseAgents([
    RAW,
    { ...RAW, name: 'A second row for the same agent' },
    { name: 'No id at all' },
    null,
    { id: 125, name: 'Archie Santiago Miranda', email: 'archie@elsewhere.example', team: null },
  ]);
  assert.equal(agents.length, 2);
  assert.equal(agents[0].name, 'Glyn Wilks');
  assert.equal(agents[1].haloAgentId, 125);
});

test('the Halo team list is derived from the agents, not from an endpoint', () => {
  // Halo answers /Team with eleven teams while the agents between them name
  // sixteen. Deriving it from the agents is the only way the screen shows
  // the rows somebody needs to map.
  const agents = normaliseAgents([
    { id: 1, name: 'One', email: 'one@x.example', team: 'Service Desk | Level 1' },
    { id: 2, name: 'Two', email: 'two@x.example', team: 'Service Desk | Level 1' },
    { id: 3, name: 'Three', email: 'three@x.example', team: 'Administration' },
    { id: 4, name: 'Four', email: 'four@x.example', team: null },
  ]);
  const teams = haloTeamsInUse(agents);
  assert.deepEqual(teams.map((t) => t.name), ['Administration', 'Service Desk | Level 1']);
  assert.equal(teams[1].agents, 2);
  assert.deepEqual(teams[1].sample, ['One', 'Two']);
});

test('a mapping to nothing and no mapping at all are different rows', () => {
  const map = mapByName([
    { haloTeamName: 'Triage', teamId: 'team-sd' },
    { haloTeamName: 'Derbarl Internal IT', teamId: null },
  ]);
  assert.equal(map.get('triage').teamId, 'team-sd');
  assert.equal(map.has('derbarl internal it'), true);
  assert.equal(map.get('derbarl internal it').teamId, null);
  assert.equal(map.has('sales'), false);
});

test('a mapped team is set on somebody who has no team yet', () => {
  const plan = planAgentSync(
    [agent({ team: 'Triage' })],
    [user()],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.willSet.length, 1);
  assert.equal(plan.willSet[0].teamId, 'team-sd');
  assert.equal(plan.willSet[0].to, 'Service Desk');
  assert.equal(plan.conflicts.length, 0);
});

test('a team an administrator set by hand is left alone and reported', () => {
  const plan = planAgentSync(
    [agent({ team: 'Triage' })],
    [user({ teamId: 'team-eng', teamSource: 'hand' })],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.willSet.length, 0);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].currentTeamName, 'Engineer');
  assert.equal(plan.conflicts[0].haloMapsTo, 'Service Desk');

  // What Halo says is still recorded against the person, even though it lost.
  const change = plan.changes.find((c) => c.userId === 'u1');
  assert.equal(change.haloTeamName, 'Triage');
  assert.equal(change.setsTeam, false);
  assert.equal(change.teamId, 'team-eng');
});

test('a team an earlier sync set is replaced by this one', () => {
  const plan = planAgentSync(
    [agent({ team: 'Triage' })],
    [user({ teamId: 'team-eng', teamSource: 'halo' })],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.conflicts.length, 0);
  assert.equal(plan.willSet.length, 1);
  assert.equal(plan.willSet[0].from, 'Engineer');
  assert.equal(plan.willSet[0].to, 'Service Desk');
});

test('an unmapped Halo team changes nobody and says who is waiting on it', () => {
  const plan = planAgentSync(
    [agent({ team: 'Service Desk Leaders' })],
    [user()],
    [],
    TEAM_NAMES,
  );
  assert.equal(plan.willSet.length, 0);
  assert.equal(plan.unmappedTeams.length, 1);
  assert.equal(plan.unmappedTeams[0].name, 'Service Desk Leaders');
  assert.deepEqual(plan.unmappedTeams[0].people, ['Glyn Wilks']);
});

test('a Halo team mapped to nothing is a decision, not an unmapped team', () => {
  const plan = planAgentSync(
    [agent({ team: 'Derbarl Internal IT' })],
    [user()],
    [{ haloTeamName: 'Derbarl Internal IT', teamId: null }],
    TEAM_NAMES,
  );
  assert.equal(plan.unmappedTeams.length, 0);
  assert.equal(plan.mappedToNothing.length, 1);
  assert.equal(plan.willSet.length, 0);
});

test('nothing matches on a name, only on an address', () => {
  const plan = planAgentSync(
    [agent({ email: 'someone.else@lindentech.com.au', ad: null })],
    [user()],
    [{ haloTeamName: 'Administration', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.matched, 0);
  assert.equal(plan.agentsWithoutUser.length, 1);
  assert.equal(plan.usersWithoutAgent.length, 1);
});

test('the UPN Halo holds is the second key, after the address', () => {
  const plan = planAgentSync(
    [agent({ email: 'gw@someoldaddress.example' })],
    [user()],
    [],
    TEAM_NAMES,
  );
  assert.equal(plan.matched, 1);
});

test('an agent with no team in Halo changes nothing and is counted', () => {
  const plan = planAgentSync([agent({ team: null })], [user()], [], TEAM_NAMES);
  assert.equal(plan.noTeamInHalo.length, 1);
  assert.equal(plan.willSet.length, 0);
  assert.equal(plan.unmappedTeams.length, 0);
});

test('somebody who has left Halo but still has an account here is reported', () => {
  const plan = planAgentSync(
    [agent({ isdisabled: true })],
    [user()],
    [],
    TEAM_NAMES,
  );
  assert.equal(plan.disabledInHalo.length, 1);
  assert.equal(plan.disabledInHalo[0].name, 'Glyn Wilks');
});

test('a disabled agent never sets a live person\'s team', () => {
  // A leaver's team is whatever it was the day they went. Letting that set
  // somebody's accountability turns a stale fact into a current one.
  const plan = planAgentSync(
    [agent({ isdisabled: true, team: 'Triage' })],
    [user()],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.willSet.length, 0);
  assert.equal(plan.disabledInHalo.length, 1);
  assert.equal(plan.changes[0].setsTeam, false);
});

test('leavers with no account here are counted rather than listed', () => {
  // Halo keeps 53 disabled agents beside 37 live ones. A list of them is
  // noise sitting on top of the one list that is actually a job.
  const agents = normaliseAgents([
    { id: 1, name: 'Still here', email: 'here@x.example', team: 'Triage' },
    { id: 2, name: 'Long gone', email: 'gone@x.example', team: 'Triage', isdisabled: true },
    { id: 3, name: 'Also gone', email: 'gone2@x.example', team: 'Triage', isdisabled: true },
  ]);
  const plan = planAgentSync(agents, [], [], TEAM_NAMES);
  assert.equal(plan.agentsWithoutUser.length, 1);
  assert.equal(plan.agentsWithoutUser[0].name, 'Still here');
  assert.equal(plan.leaversWithoutUser, 2);
});

test('a retired team nobody live is on is not offered to be mapped', () => {
  const agents = normaliseAgents([
    { id: 1, name: 'Here', email: 'here@x.example', team: 'Triage' },
    { id: 2, name: 'Gone', email: 'gone@x.example', team: 'Red Team - Level 1 (Retired)', isdisabled: true },
  ]);
  assert.deepEqual(haloTeamsInUse(agents).map((t) => t.name), ['Triage']);
});

test('somebody who left and came back is matched to the live record', () => {
  const agents = normaliseAgents([
    { id: 11, name: 'Old record', email: 'glyn@lindentech.com.au', team: 'Triage', isdisabled: true },
    { id: 12, name: 'Glyn Wilks', email: 'glyn@lindentech.com.au', team: 'Triage' },
  ]);
  const plan = planAgentSync(
    agents,
    [user()],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.matched, 1);
  assert.equal(plan.willSet.length, 1);
  assert.equal(plan.willSet[0].haloAgentId, 12);
  // Said out loud rather than quietly overwriting the link.
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.duplicates[0].haloAgentId, 11);
  assert.equal(plan.disabledInHalo.length, 0);
});

test('an agent already on the right team is unchanged rather than rewritten', () => {
  const plan = planAgentSync(
    [agent({ team: 'Triage' })],
    [user({ teamId: 'team-sd', teamSource: 'halo' })],
    [{ haloTeamName: 'Triage', teamId: 'team-sd' }],
    TEAM_NAMES,
  );
  assert.equal(plan.unchanged, 1);
  assert.equal(plan.willSet.length, 0);
  // Still written, because the agent id and the last fetched time are facts
  // about this run rather than about the team.
  assert.equal(plan.changes.length, 1);
});

test('the summary says nothing changed out loud rather than leaving it off', () => {
  const plan = planAgentSync([agent()], [user()], [], TEAM_NAMES);
  const said = describeSync(plan);
  assert.match(said, /1 matched/);
  assert.match(said, /0 teams set/);
});

test('an ignored Halo team is dropped before anything looks at it', () => {
  // Mapping to nothing still matches the agents and still lists them,
  // which is right for Sales and wrong for a client's own IT staff.
  const agents = normaliseAgents([
    { id: 1, name: 'Ours', email: 'ours@lindentech.com.au', team: 'Solutions' },
    { id: 2, name: 'Theirs', email: 'cowan@dyhs.org.au', team: 'Derbarl Internal IT' },
  ]);
  const plan = planAgentSync(agents, [], [
    { haloTeamName: 'Derbarl Internal IT', teamId: null, ignored: true },
  ], TEAM_NAMES);

  assert.equal(plan.ignoredAgents, 1);
  assert.deepEqual(plan.ignoredTeams, ['Derbarl Internal IT']);
  // Not matched, not counted, not listed anywhere else.
  assert.equal(plan.agentsWithoutUser.length, 1, 'only the one that is ours');
  assert.equal(plan.agentsWithoutUser[0].name, 'Ours');
  assert.equal(plan.unmappedTeams.find((t) => t.name === 'Derbarl Internal IT'), undefined);
});

test('ignored is stronger than mapped to nothing', () => {
  const agents = normaliseAgents([
    { id: 1, name: 'Sales person', email: 'sales@lindentech.com.au', team: 'Sales' },
  ]);
  const toNothing = planAgentSync(agents, [], [
    { haloTeamName: 'Sales', teamId: null, ignored: false },
  ], TEAM_NAMES);
  assert.equal(toNothing.ignoredAgents, 0);
  assert.equal(toNothing.agentsWithoutUser.length, 1, 'still listed');

  const ignored = planAgentSync(agents, [], [
    { haloTeamName: 'Sales', teamId: null, ignored: true },
  ], TEAM_NAMES);
  assert.equal(ignored.ignoredAgents, 1);
  assert.equal(ignored.agentsWithoutUser.length, 0, 'gone entirely');
});
