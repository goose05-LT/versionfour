import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SUBJECT_KINDS, subjectName, whoKey, identityOf, reaches,
  buildRegister, filterRegister, registerSummary, whoDirectory, forWho,
} from '../src/domain/raci.js';

const ME = { id: 'u1', name: 'Glyn Wilks', teamId: 't-sd' };
const MY_ROLES = [{ roleId: 'r-tam', roleName: 'Technical Account Manager' }];

const ITEMS = [
  { subjectType: 'plan_feature', subjectId: 'f1', name: 'Quarterly Security Review', context: 'Security' },
  { subjectType: 'plan_feature', subjectId: 'f2', name: 'Patch management', context: 'Endpoints' },
  { subjectType: 'standard', subjectId: 's1', name: 'MFA on every account', context: 'Identity' },
  { subjectType: 'process_template', subjectId: 'p1', name: 'Onboard a new user', context: 'People' },
];

const ENTRIES = [
  // f1: the TAM answers for it, the Security team does it, Billing is told.
  { id: 'e1', subjectType: 'plan_feature', subjectId: 'f1', kind: 'accountable', roleId: 'r-tam', roleName: 'Technical Account Manager' },
  { id: 'e2', subjectType: 'plan_feature', subjectId: 'f1', kind: 'responsible', teamId: 't-sec', teamName: 'Security' },
  { id: 'e3', subjectType: 'plan_feature', subjectId: 'f1', kind: 'informed', teamId: 't-bill', teamName: 'Billing' },
  // f2: Service Desk does it, nobody answers for it.
  { id: 'e4', subjectType: 'plan_feature', subjectId: 'f2', kind: 'responsible', teamId: 't-sd', teamName: 'Service Desk' },
  // s1: named person accountable, and the same person consulted.
  { id: 'e5', subjectType: 'standard', subjectId: 's1', kind: 'accountable', userId: 'u1', userName: 'Glyn Wilks' },
  { id: 'e6', subjectType: 'standard', subjectId: 's1', kind: 'responsible', teamId: 't-sec', teamName: 'Security' },
  // p1: nobody at all.
];

function built(identity = null) {
  return buildRegister({ items: ITEMS, entries: ENTRIES, identity });
}

describe('what the register is', () => {
  it('names every subject type it can hold', () => {
    assert.equal(SUBJECT_KINDS.length, 6);
    assert.equal(subjectName('plan_feature'), 'Plan inclusion');
    assert.equal(subjectName('process_template_step'), 'Process step');
  });

  it('falls back to the raw key rather than inventing a name', () => {
    assert.equal(subjectName('something_new'), 'something_new');
  });

  it('gives one key per party, with the kind in it', () => {
    assert.equal(whoKey({ userId: 'u1' }), 'user:u1');
    assert.equal(whoKey({ roleId: 'r1' }), 'role:r1');
    assert.equal(whoKey({ teamId: 't1' }), 'team:t1');
    // A row naming nobody is refused by the database, so this is the
    // answer for a row that somehow got through rather than a shrug.
    assert.equal(whoKey({}), null);
    assert.equal(whoKey(null), null);
  });

  it('puts the four columns on every row, empty where nobody is named', () => {
    const rows = built();
    const p1 = rows.find((r) => r.subjectId === 'p1');
    assert.deepEqual(p1.responsible, []);
    assert.deepEqual(p1.accountable, []);
    assert.deepEqual(p1.consulted, []);
    assert.deepEqual(p1.informed, []);
    assert.equal(p1.named, false);
  });

  it('carries the context, because four things are called Review', () => {
    const rows = built();
    assert.equal(rows.find((r) => r.subjectId === 'f1').context, 'Security');
  });
});

describe('what counts as a gap', () => {
  it('counts a missing accountable and a missing responsible', () => {
    const rows = built();
    assert.deepEqual(rows.find((r) => r.subjectId === 'f2').gaps, ['accountable']);
    assert.deepEqual(rows.find((r) => r.subjectId === 'p1').gaps, ['accountable', 'responsible']);
  });

  it('never counts consulted or informed, because empty there is an answer', () => {
    const rows = built();
    const f1 = rows.find((r) => r.subjectId === 'f1');
    assert.deepEqual(f1.consulted, []);
    assert.deepEqual(f1.gaps, []);
  });
});

describe('what reaches me', () => {
  const identity = identityOf(ME, { roles: MY_ROLES });

  it('is me, the roles I hold and the team I am in', () => {
    assert.deepEqual([...identity.keys].sort(), ['role:r-tam', 'team:t-sd', 'user:u1']);
  });

  it('is nothing at all for nobody', () => {
    const none = identityOf(null);
    assert.equal(none.keys.size, 0);
    assert.equal(reaches({ userId: 'u1' }, none), null);
  });

  it('says how a row reached me rather than only that it did', () => {
    assert.equal(reaches({ userId: 'u1' }, identity), 'name');
    assert.equal(reaches({ roleId: 'r-tam' }, identity), 'role');
    assert.equal(reaches({ teamId: 't-sd' }, identity), 'team');
    assert.equal(reaches({ teamId: 't-sec' }, identity), null);
  });

  it('marks the rows that reach me and the ones that do not', () => {
    const rows = built(identity);
    assert.equal(rows.find((r) => r.subjectId === 'f1').mine, true);
    assert.equal(rows.find((r) => r.subjectId === 'f2').mine, true);
    assert.equal(rows.find((r) => r.subjectId === 's1').mine, true);
    assert.equal(rows.find((r) => r.subjectId === 'p1').mine, false);
  });

  it('prefers the strongest claim when a row reaches me twice', () => {
    const rows = buildRegister({
      items: [ITEMS[0]],
      entries: [
        { id: 'a', subjectType: 'plan_feature', subjectId: 'f1', kind: 'responsible', teamId: 't-sd', teamName: 'Service Desk' },
        { id: 'b', subjectType: 'plan_feature', subjectId: 'f1', kind: 'accountable', userId: 'u1', userName: 'Glyn Wilks' },
      ],
      identity,
    });
    // Named beats in the team. Saying "through your team" would be the
    // weaker of two true answers.
    assert.equal(rows[0].mineHow, 'name');
    assert.deepEqual(rows[0].mineKinds.sort(), ['accountable', 'responsible']);
  });

  it('reaches nobody when nobody is asking', () => {
    const rows = built(null);
    assert.equal(rows.every((r) => r.mine === false), true);
  });
});

describe('narrowing it', () => {
  const identity = identityOf(ME, { roles: MY_ROLES });
  const rows = built(identity);

  it('to mine', () => {
    assert.equal(filterRegister(rows, { mine: true }).length, 3);
  });

  it('to one party, across every column', () => {
    assert.equal(filterRegister(rows, { who: 'team:t-sec' }).length, 2);
    assert.equal(filterRegister(rows, { who: 'team:t-bill' }).length, 1);
  });

  it('to one party in one column', () => {
    assert.equal(filterRegister(rows, { who: 'team:t-sec', kind: 'responsible' }).length, 2);
    assert.equal(filterRegister(rows, { who: 'team:t-sec', kind: 'accountable' }).length, 0);
  });

  it('to a column with anybody in it', () => {
    assert.equal(filterRegister(rows, { kind: 'informed' }).length, 1);
    assert.equal(filterRegister(rows, { kind: 'consulted' }).length, 0);
  });

  it('to the gaps, and to the rows with nobody at all', () => {
    assert.equal(filterRegister(rows, { gapsOnly: true }).length, 2);
    assert.equal(filterRegister(rows, { unnamedOnly: true }).length, 1);
  });

  it('by text, over the item and the names on it', () => {
    assert.equal(filterRegister(rows, { q: 'patch' }).length, 1);
    assert.equal(filterRegister(rows, { q: 'billing' }).length, 1);
    assert.equal(filterRegister(rows, { q: 'nothing like this' }).length, 0);
  });

  it('by several at once, and they all have to hold', () => {
    assert.equal(filterRegister(rows, { mine: true, gapsOnly: true }).length, 1);
    assert.equal(filterRegister(rows, { subjectType: 'standard', mine: true }).length, 1);
  });

  it('with nothing asked, it narrows nothing', () => {
    assert.equal(filterRegister(rows, {}).length, rows.length);
    assert.equal(filterRegister(rows).length, rows.length);
  });
});

describe('the counts above the table', () => {
  it('report what is unowned as itself, with no score', () => {
    const summary = registerSummary(built(identityOf(ME, { roles: MY_ROLES })));
    assert.deepEqual(summary, {
      total: 4, named: 2, noAccountable: 1, noResponsible: 0, nobody: 1, mine: 3,
    });
  });

  it('counts a row with nobody once, and not also as two gaps', () => {
    const summary = registerSummary(built());
    assert.equal(summary.nobody, 1);
    assert.equal(summary.noAccountable + summary.noResponsible, 1);
  });

  it('says nothing rather than dividing by zero on an empty register', () => {
    assert.deepEqual(registerSummary([]), {
      total: 0, named: 0, noAccountable: 0, noResponsible: 0, nobody: 0, mine: 0,
    });
  });
});

describe('everyone named anywhere', () => {
  it('counts each party per column rather than as one number', () => {
    const who = whoDirectory(built());
    const security = who.find((w) => w.who === 'team:t-sec');
    assert.deepEqual(
      { r: security.responsible, a: security.accountable, total: security.total },
      { r: 2, a: 0, total: 2 },
    );
  });

  it('puts teams first, then roles, then named people', () => {
    const who = whoDirectory(built());
    assert.deepEqual(who.map((w) => w.whoKind), ['team', 'team', 'team', 'role', 'person']);
  });

  it('leaves out a party nobody named, because this is what is carried', () => {
    const who = whoDirectory(built());
    assert.equal(who.some((w) => w.who === 'team:t-nobody'), false);
  });
});

describe('one party, read from their end', () => {
  it('lists what they hold and in which column', () => {
    const mine = forWho(built(), 'team:t-sec');
    assert.equal(mine.name, 'Security');
    assert.equal(mine.total, 2);
    assert.deepEqual(mine.counts, {
      responsible: 2, accountable: 0, consulted: 0, informed: 0,
    });
    assert.deepEqual(mine.rows.map((r) => r.holds), [['responsible'], ['responsible']]);
  });

  it('says plainly that somebody carries nothing', () => {
    const none = forWho(built(), 'team:t-nobody');
    assert.equal(none.total, 0);
    assert.equal(none.name, null);
  });

  it('asked about nobody, answers about nobody', () => {
    assert.deepEqual(forWho(built(), null).rows, []);
  });
});
