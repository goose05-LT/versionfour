// Two more ways to name somebody on the RACI, and the field one of them
// reads.
//
// Glyn, 09/12/2026: "I need ability to select multiple teams, roles etc as
// it could be leader of a team... I also need to add options for the
// clients account manager which will sync from Halo or added manually. So,
// i should say TAM is accountable etc." And: "I also need a field called
// system owner on the systems. and this should also be able to be selected
// as an option on our RACI."
//
// The thing worth testing is not that the columns exist. It is that a
// slot and its occupant stay apart: "the account manager" is what was
// agreed, and who that is this morning is a different fact that moves
// without anybody opening the screen. Everything below is one of those
// two not being allowed to stand in for the other.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  RELATIONS, isRelation, relationName, whoKind, nameOf, holderOf,
  resolve, accountableChange,
} from '../src/domain/accountability.js';
import {
  whoKey, identityOf, reaches, buildRegister, whoDirectory, filterRegister,
} from '../src/domain/raci.js';

const AM = {
  id: 'e-am',
  subjectType: 'plan_feature',
  subjectId: 'f1',
  kind: 'accountable',
  relation: 'account_manager',
};

const NINJA_OWNER = {
  id: 'e-sys',
  subjectType: 'plan_feature',
  subjectId: 'f1',
  kind: 'responsible',
  systemOwnerId: 'sys-ninja',
  systemName: 'NinjaRMM',
  ownerUserId: 'u-derick',
  ownerUserName: 'Derick Dao',
};

describe('the positions a client has', () => {
  it('knows the two, and refuses one it has never heard of', () => {
    assert.deepEqual(RELATIONS.map((r) => r.key), ['account_manager', 'tam']);
    assert.equal(isRelation('tam'), true);
    assert.equal(isRelation('vcio'), false);
    assert.equal(relationName('account_manager'), 'Account manager');
  });

  it('is its own kind of party, not a role and not a person', () => {
    assert.equal(whoKind(AM), 'position');
    assert.equal(whoKind(NINJA_OWNER), 'system');
    assert.equal(whoKind({ roleId: 'r1' }), 'role');
  });
});

describe('the slot and whoever is in it', () => {
  it('names the slot, because that is what was agreed', () => {
    assert.equal(nameOf(AM), 'Account manager');
    assert.equal(nameOf(NINJA_OWNER), 'Owner of NinjaRMM');
  });

  it('keeps the occupant apart from the slot', () => {
    assert.equal(holderOf(NINJA_OWNER), 'Derick Dao');
    // A team, a role or a person is already the answer. There is no
    // second line to draw and null here means exactly that.
    assert.equal(holderOf({ teamId: 't1', teamName: 'Security' }), null);
  });

  it('says nobody holds it rather than quietly naming nobody', () => {
    // A position on a tenant wide thing has no single occupant, and a
    // system nobody owns has none at all. Both come back null, and the
    // screen is what says which, because they are different sentences.
    assert.equal(holderOf({ relation: 'tam' }), null);
    assert.equal(holderOf({ systemOwnerId: 'sys-x', systemName: 'Xero' }), null);
  });

  it('does not pretend a deleted system still has a name', () => {
    assert.equal(
      nameOf({ systemOwnerId: 'gone' }),
      'Owner of a system that no longer exists',
    );
  });
});

describe('one party across every row that names it', () => {
  it('keys a position by the position, not by who holds it', () => {
    assert.equal(whoKey(AM), 'relation:account_manager');
    // The same slot on another client is the same party here, which is
    // what lets the directory say "the account manager is accountable
    // for eleven things" rather than listing sixty people.
    assert.equal(whoKey({ relation: 'account_manager', relationUserName: 'Someone Else' }),
      'relation:account_manager');
  });

  it('keys a system owner by the system', () => {
    assert.equal(whoKey(NINJA_OWNER), 'system:sys-ninja');
  });

  it('counts a position once per row in the directory', () => {
    const rows = buildRegister({
      items: [
        { subjectType: 'client', subjectId: 'c1', name: 'Bourkes' },
        { subjectType: 'client', subjectId: 'c2', name: 'Shermac' },
      ],
      entries: [
        { id: '1', subjectType: 'client', subjectId: 'c1', kind: 'accountable', relation: 'account_manager', relationUserName: 'Jo' },
        { id: '2', subjectType: 'client', subjectId: 'c2', kind: 'accountable', relation: 'account_manager', relationUserName: 'Sam' },
      ],
    });
    const directory = whoDirectory(rows);
    assert.equal(directory.length, 1);
    assert.equal(directory[0].who, 'relation:account_manager');
    assert.equal(directory[0].accountable, 2);
  });
});

describe('whether a row is mine', () => {
  const me = { id: 'u-jo', name: 'Jo', teamId: null };

  it('reaches the manager of that client and nobody else', () => {
    const identity = identityOf(me, { managesClients: ['c1'] });
    const mine = { subjectType: 'client', subjectId: 'c1' };
    const theirs = { subjectType: 'client', subjectId: 'c2' };
    assert.equal(reaches(AM, identity, mine), 'position');
    assert.equal(reaches(AM, identity, theirs), null);
  });

  it('reaches every account manager on a thing that is not a client', () => {
    // "The account manager is accountable for the monthly report" really
    // does reach all of them: there is no one client to narrow it to.
    const identity = identityOf(me, { managesClients: ['c9'] });
    assert.equal(reaches(AM, identity, { subjectType: 'plan_feature', subjectId: 'f1' }), 'position');
  });

  it('does not let managing a client make the TAM row yours', () => {
    const identity = identityOf(me, { managesClients: ['c1'] });
    const tam = { relation: 'tam' };
    assert.equal(reaches(tam, identity, { subjectType: 'client', subjectId: 'c1' }), null);
  });

  it('reaches somebody because they own the system', () => {
    const identity = identityOf(me, { ownsSystems: ['sys-ninja'] });
    assert.equal(reaches(NINJA_OWNER, identity), 'system');
    assert.equal(reaches(NINJA_OWNER, identityOf(me)), null);
  });

  it('says which claim is the strongest when a row reaches twice', () => {
    const identity = identityOf({ id: 'u-jo', teamId: 't-sd' }, { managesClients: ['c1'] });
    const rows = buildRegister({
      items: [{ subjectType: 'client', subjectId: 'c1', name: 'Bourkes' }],
      entries: [
        { id: '1', subjectType: 'client', subjectId: 'c1', kind: 'responsible', relation: 'account_manager' },
        { id: '2', subjectType: 'client', subjectId: 'c1', kind: 'responsible', teamId: 't-sd', teamName: 'Service Desk' },
      ],
      identity,
    });
    assert.equal(rows[0].mine, true);
    // Looking after the client is a fact about you. Being in a team of
    // forty is a fact about forty things you have never read.
    assert.equal(rows[0].mineHow, 'position');
  });
});

describe('what the register draws', () => {
  const rows = buildRegister({
    items: [{ subjectType: 'plan_feature', subjectId: 'f1', name: 'Patch management', context: 'Endpoints' }],
    entries: [
      AM,
      NINJA_OWNER,
      { id: 'e-t', subjectType: 'plan_feature', subjectId: 'f1', kind: 'responsible', teamId: 't-sd', teamName: 'Service Desk' },
      { id: 'e-p', subjectType: 'plan_feature', subjectId: 'f1', kind: 'responsible', userId: 'u1', userName: 'Glyn Wilks' },
    ],
  });

  it('carries the occupant beside the slot', () => {
    const owner = rows[0].responsible.find((c) => c.whoKind === 'system');
    assert.equal(owner.name, 'Owner of NinjaRMM');
    assert.equal(owner.holder, 'Derick Dao');
  });

  it('orders the durable answers before the fragile ones', () => {
    assert.deepEqual(rows[0].responsible.map((c) => c.whoKind), ['team', 'system', 'person']);
  });

  it('counts a position as somebody accountable, so the row is not a gap', () => {
    assert.deepEqual(rows[0].gaps, []);
  });

  it('can be narrowed to one position', () => {
    const only = filterRegister(rows, { who: 'relation:account_manager' });
    assert.equal(only.length, 1);
    assert.equal(filterRegister(rows, { who: 'relation:tam' }).length, 0);
  });
});

describe('replacing whoever is accountable', () => {
  it('names the position it is replacing, not its occupant', () => {
    const change = accountableChange([AM], { teamId: 't-sd', teamName: 'Service Desk' });
    assert.equal(change.replaces.relation, 'account_manager');
    assert.match(change.text, /replacing Account manager/);
  });

  it('knows a position is already accountable', () => {
    const change = accountableChange([AM], { relation: 'account_manager' });
    assert.equal(change.replaces, null);
    assert.equal(change.text, 'Account manager is already accountable.');
  });

  it('treats a different position as a real change', () => {
    const change = accountableChange([AM], { relation: 'tam' });
    assert.equal(change.replaces.relation, 'account_manager');
  });

  it('resolve still finds the one accountable when it is a position', () => {
    const answer = resolve([AM, NINJA_OWNER]);
    assert.equal(answer.hasAccountable, true);
    assert.equal(nameOf(answer.accountable), 'Account manager');
    assert.equal(answer.responsible.length, 1);
  });
});
