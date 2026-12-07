import assert from 'node:assert/strict';
import test from 'node:test';

import {
  KINDS,
  DECIDING_KINDS,
  SUBJECTS,
  resolve,
  describe as describeRaci,
  whoKind,
  gaps,
  summarise,
  accountableChange,
  resolveSystems,
  describeSystems,
} from '../src/domain/accountability.js';

const TAM = { kind: 'accountable', teamId: 't-tam', teamName: 'Technical Account Manager' };
const TAM_R = { kind: 'responsible', teamId: 't-tam', teamName: 'Technical Account Manager' };
const SEC = { kind: 'responsible', teamId: 't-sec', teamName: 'Security' };
const DESK = { kind: 'responsible', teamId: 't-desk', teamName: 'Service Desk' };

test('the four kinds are the four kinds, in RACI order', () => {
  // Responsible first, because the letters are R A C I and a screen that
  // draws them in a different order from the acronym it is named after
  // makes the reader check twice every time.
  assert.deepEqual(KINDS, ['responsible', 'accountable', 'consulted', 'informed']);
  assert.deepEqual(DECIDING_KINDS, ['responsible', 'accountable']);
  assert.ok(SUBJECTS.includes('plan_feature'));
  assert.ok(SUBJECTS.includes('standard'));
  assert.ok(SUBJECTS.includes('client'));
});

// --- Glyn's two examples ----------------------------------------------------

test('the monthly report: the TAM is accountable and responsible', () => {
  const r = resolve([TAM, TAM_R]);
  assert.equal(r.accountable.teamName, 'Technical Account Manager');
  assert.deepEqual(r.responsible.map((x) => x.teamName), ['Technical Account Manager']);
  assert.equal(r.sameTeamBoth, true, 'one team owning it end to end is normal, not a mistake');
  assert.equal(
    describeRaci([TAM, TAM_R]),
    'Technical Account Manager, accountable and responsible',
  );
});

test('the quarterly security review: the TAM delivers, Security does it', () => {
  const r = resolve([TAM, SEC]);
  assert.equal(r.accountable.teamName, 'Technical Account Manager');
  assert.deepEqual(r.responsible.map((x) => x.teamName), ['Security']);
  assert.equal(r.sameTeamBoth, false);
  assert.equal(
    describeRaci([TAM, SEC]),
    'Technical Account Manager accountable, Security responsible',
  );
});

test('responsible can be several, because work gets shared', () => {
  const r = resolve([TAM, SEC, DESK]);
  assert.equal(r.responsible.length, 2);
  assert.equal(
    describeRaci([TAM, SEC, DESK]),
    'Technical Account Manager accountable, Security and Service Desk responsible',
  );
});

// --- the rule that makes it worth having ------------------------------------

test('only one accountable survives, and two is reported rather than hidden', () => {
  const second = { kind: 'accountable', teamId: 't-sec', teamName: 'Security' };
  const r = resolve([TAM, second]);
  assert.ok(r.conflict, 'the screen is told, rather than quietly showing the first');
  assert.equal(r.conflict.length, 2);
});

test('setting accountable says who it replaces before it happens', () => {
  const change = accountableChange([TAM], { teamId: 't-sec', teamName: 'Security' });
  assert.equal(change.replaces.teamName, 'Technical Account Manager');
  assert.match(change.text, /replacing Technical Account Manager/);
  assert.match(change.text, /Only one can be/);
});

test('setting the same one again is not a replacement', () => {
  const change = accountableChange([TAM], { teamId: 't-tam', teamName: 'Technical Account Manager' });
  assert.equal(change.replaces, null);
  assert.match(change.text, /already accountable/);
});

test('setting accountable where there was none says just that', () => {
  const change = accountableChange([], { teamId: 't-tam', teamName: 'Technical Account Manager' });
  assert.equal(change.replaces, null);
  assert.match(change.text, /becomes accountable/);
});

// --- what is missing --------------------------------------------------------

test('nobody named reads as nobody named, not as fine', () => {
  assert.equal(describeRaci([]), 'Nobody named');
  assert.deepEqual(gaps([]), ['accountable', 'responsible']);
});

test('responsible with nobody accountable is a different problem from neither', () => {
  assert.deepEqual(gaps([SEC]), ['accountable']);
  assert.equal(describeRaci([SEC]), 'Security responsible, nobody accountable');

  assert.deepEqual(gaps([TAM]), ['responsible']);
  assert.equal(describeRaci([TAM]), 'Technical Account Manager accountable, nobody responsible');
});

test('a deleted row counts for nothing', () => {
  const r = resolve([TAM, { ...SEC, deletedAt: '2026-11-22' }]);
  assert.equal(r.responsible.length, 0);
});

test('the summary counts the three states apart', () => {
  const counts = summarise(new Map([
    ['a', [TAM, SEC]],
    ['b', [TAM]],
    ['c', [SEC]],
    ['d', []],
  ]));
  assert.equal(counts.total, 4);
  assert.equal(counts.named, 1);
  assert.equal(counts.noResponsible, 1);
  assert.equal(counts.noAccountable, 1);
  assert.equal(counts.nobody, 1);
});

// --- people as well as teams ------------------------------------------------

test('a named person can hold it, and teams sort first', () => {
  const person = { kind: 'responsible', userId: 'u1', userName: 'Glyn Wilks' };
  const r = resolve([TAM, person, SEC]);
  assert.deepEqual(r.responsible.map((x) => x.teamName ?? x.userName), ['Security', 'Glyn Wilks']);
});

test('a row whose team was deleted still reads as something', () => {
  const orphan = { kind: 'responsible', teamId: 't-gone' };
  assert.match(describeRaci([TAM, orphan]), /no longer exists/);
});

// --- systems ----------------------------------------------------------------

const SYSTEMS = [
  { id: 's-hunt', name: 'Huntress', vendor: 'Huntress', purpose: 'Managed EDR and 24x7 SOC' },
  { id: 's-ecp', name: 'ECPPro', purpose: 'Reporting' },
  { id: 's-old', name: 'Retired thing', retiredAt: '2026-01-01' },
];

test('a system link reads with its purpose', () => {
  const resolved = resolveSystems(
    [{ id: 'l1', systemId: 's-hunt', purpose: 'Where EDR is implemented' }],
    SYSTEMS,
  );
  assert.equal(resolved[0].name, 'Huntress');
  assert.equal(resolved[0].purpose, 'Where EDR is implemented');
  assert.equal(resolved[0].purposeIsGeneral, false);
});

test('with no purpose of its own it falls back to the system, and says so', () => {
  const resolved = resolveSystems([{ id: 'l1', systemId: 's-ecp' }], SYSTEMS);
  assert.equal(resolved[0].purpose, 'Reporting');
  assert.equal(resolved[0].purposeIsGeneral, true,
    'so a screen can tell a written purpose from a borrowed one');
});

test('a retired system still shows, flagged, rather than vanishing', () => {
  const resolved = resolveSystems([{ id: 'l1', systemId: 's-old' }], SYSTEMS);
  assert.equal(resolved[0].retired, true);
  assert.equal(resolved[0].name, 'Retired thing');
});

test('a link to a system nobody can find says so rather than showing a blank', () => {
  const resolved = resolveSystems([{ id: 'l1', systemId: 's-missing' }], SYSTEMS);
  assert.match(resolved[0].name, /no longer exists/);
});

test('no system named is its own sentence', () => {
  assert.equal(describeSystems([]), 'No system named');
  assert.equal(
    describeSystems(resolveSystems(
      [{ systemId: 's-hunt' }, { systemId: 's-ecp' }], SYSTEMS,
    )),
    'ECPPro, Huntress',
  );
});

// --- roles are not teams -----------------------------------------------------

test('a role, a team and a person are three different answers', () => {
  assert.equal(whoKind({ teamId: 't1' }), 'team');
  assert.equal(whoKind({ roleId: 'r1' }), 'role');
  assert.equal(whoKind({ userId: 'u1' }), 'person');
  assert.equal(whoKind({}), null);
});

test('a role is named on screen the same way a team is', () => {
  const entries = [
    { kind: 'accountable', roleId: 'r1', roleName: 'Technical Account Manager' },
    { kind: 'responsible', teamId: 't1', teamName: 'Service Desk' },
  ];
  assert.equal(
    describeRaci(entries),
    'Technical Account Manager accountable, Service Desk responsible',
  );
});

test('they sort team, then role, then person, so a screen reads the same every time', () => {
  const entries = [
    { kind: 'responsible', userId: 'u1', userName: 'Zoe' },
    { kind: 'responsible', roleId: 'r1', roleName: 'Patching Coordinator' },
    { kind: 'responsible', teamId: 't1', teamName: 'Service Desk' },
  ];
  assert.deepEqual(
    resolve(entries).responsible.map((e) => whoKind(e)),
    ['team', 'role', 'person'],
  );
});

test('replacing a team with a role says so rather than reading as no change', () => {
  const entries = [{ kind: 'accountable', teamId: 't1', teamName: 'Service Desk' }];
  const change = accountableChange(entries, { roleId: 'r1', roleName: 'Patching Coordinator' });
  assert.ok(change.replaces);
  assert.match(change.text, /Patching Coordinator becomes accountable, replacing Service Desk/);
});

test('naming the same role again is not a change', () => {
  const entries = [{ kind: 'accountable', roleId: 'r1', roleName: 'TAM' }];
  const change = accountableChange(entries, { roleId: 'r1', roleName: 'TAM' });
  assert.equal(change.replaces, null);
  assert.match(change.text, /already accountable/);
});
