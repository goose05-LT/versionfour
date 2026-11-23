import assert from 'node:assert/strict';
import test from 'node:test';

import {
  normaliseTeamName,
  suggestTeam,
  buildTeamMapView,
  summariseTeamMap,
} from '../src/domain/teamMatch.js';

// The teams Lindentech might type, once both lists are filled in.
const TEAMS = [
  { id: 't-sd', name: 'Service Desk' },
  { id: 't-sec', name: 'Security' },
  { id: 't-eng', name: 'Engineer' },
  { id: 't-bill', name: 'Billing' },
];

// The Halo names actually in use, read live on 23/11/2026.
const HALO = [
  'Administration', 'Automations', 'Automations | Level 1',
  'Derbarl Internal IT', 'Developers', 'Finance', 'Sales', 'Security',
  'Service Desk | Corporate', 'Service Desk | Enterprise ',
  'Service Desk | Level 1', 'Service Desk | Level 2',
  'Service Desk Leaders', 'Solutions', 'Triage', 'ALL',
];

test('a tier is not a team', () => {
  assert.equal(normaliseTeamName('Service Desk | Level 2'), 'service desk');
  assert.equal(normaliseTeamName('Service Desk | Enterprise '), 'service desk');
  assert.equal(normaliseTeamName('Service Desk Leaders'), 'service desk');
  assert.equal(normaliseTeamName('Automations | Level 1'), 'automations');
  assert.equal(normaliseTeamName('Red Team - Level 1 (Retired)'), 'red team');
  assert.equal(normaliseTeamName('Lindentech - Service Desk'), 'service desk');
});

test('the name matching the name is the whole point', () => {
  // Glyn, 23/11/2026: if a team here has the same name as one in Halo, it
  // should match itself without anybody clicking.
  const s = suggestTeam('Security', TEAMS);
  assert.equal(s.teamId, 't-sec');
  assert.match(s.reason, /matches "Security"/);
});

test('six Halo service desk names all land on one team here', () => {
  for (const name of [
    'Service Desk | Corporate', 'Service Desk | Enterprise ',
    'Service Desk | Level 1', 'Service Desk | Level 2',
    'Service Desk Leaders', 'Triage',
  ]) {
    assert.equal(suggestTeam(name, TEAMS).teamId, 't-sd', name);
  }
});

test('Halo words that are not our words are written down rather than guessed', () => {
  assert.equal(suggestTeam('Developers', TEAMS).teamId, 't-eng');
  assert.equal(suggestTeam('Solutions', TEAMS).teamId, 't-eng');
  assert.equal(suggestTeam('Automations | Level 1', TEAMS).teamId, 't-eng');
  assert.equal(suggestTeam('Finance', TEAMS).teamId, 't-bill');
});

test('the ones that genuinely need a person say why', () => {
  const all = suggestTeam('ALL', TEAMS);
  assert.equal(all.teamId, null);
  assert.equal(all.deliberate, true);
  assert.match(all.reason, /catch all/);

  const derbarl = suggestTeam('Derbarl Internal IT', TEAMS);
  assert.equal(derbarl.teamId, null);
  assert.equal(derbarl.deliberate, true);
  assert.match(derbarl.reason, /client/);

  // Administration covers management, accounts and reception. Guessing
  // puts somebody on the wrong team and nobody notices.
  assert.equal(suggestTeam('Administration', TEAMS).deliberate, true);
});

test('a name nothing matches is not forced onto the nearest team', () => {
  const s = suggestTeam('Sales', TEAMS);
  assert.equal(s.teamId, null);
  assert.match(s.reason, /somebody has to decide/);
  assert.notEqual(s.deliberate, true, 'this one is just unmatched, not deliberate');
});

test('nothing is suggested for a team already decided', () => {
  const rows = buildTeamMapView(
    [{ name: 'Security', agents: 4 }],
    [{ id: 'm1', haloTeamName: 'Security', teamId: 't-eng', teamName: 'Engineer' }],
    TEAMS,
  );
  assert.equal(rows[0].decided, true);
  assert.equal(rows[0].teamId, 't-eng', 'the decision stands, even against the obvious match');
  assert.equal(rows[0].suggestedTeamId, null, 'and nothing is suggested over the top of it');
});

test('the four states are kept apart', () => {
  const rows = buildTeamMapView(
    [{ name: 'Sales' }, { name: 'Security' }, { name: 'ALL' }, { name: 'Derbarl Internal IT' }],
    [
      { id: 'm1', haloTeamName: 'Security', teamId: 't-sec', teamName: 'Security' },
      { id: 'm2', haloTeamName: 'ALL', teamId: null, ignored: false },
      { id: 'm3', haloTeamName: 'Derbarl Internal IT', teamId: null, ignored: true },
    ],
    TEAMS,
  );
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by.Sales.decided, false, 'nobody has decided');
  assert.equal(by.Security.teamId, 't-sec', 'mapped');
  assert.equal(by.ALL.decided, true);
  assert.equal(by.ALL.teamId, null);
  assert.equal(by.ALL.ignored, false, 'maps to nothing, but its agents still count');
  assert.equal(by['Derbarl Internal IT'].ignored, true, 'skipped entirely');
});

test('the summary counts what accept all would actually do', () => {
  const rows = buildTeamMapView(HALO.map((name) => ({ name, agents: 1 })), [], TEAMS);
  const sum = summariseTeamMap(rows);
  assert.equal(sum.total, 16);
  assert.equal(sum.decided, 0);
  // Not 16: ALL, Derbarl and Administration are deliberately unsuggested,
  // and Sales matches nothing.
  assert.equal(sum.suggestionsWaiting, rows.filter((r) => r.suggestedTeamId).length);
  assert.ok(sum.suggestionsWaiting > 0 && sum.suggestionsWaiting < 16);
});

test('with no teams typed yet, nothing is suggested and nothing breaks', () => {
  const rows = buildTeamMapView(HALO.map((name) => ({ name })), [], []);
  assert.equal(summariseTeamMap(rows).suggestionsWaiting, 0);
  assert.equal(rows.every((r) => r.suggestedTeamId === null), true);
});
