// Filing and finding the systems list.
//
// The rules worth a test here are the ones that are easy to get
// backwards: that "nobody has said" is a filter rather than a gap, that
// a retired system is out of the count as well as out of the table, and
// that the groups come out in the vocabulary's order and not the
// alphabet's.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  byName, filterSystems, filtering, groupByType, summarise, tallySystems,
} from '../public/systemList.js';
import { SYSTEM_TYPES, systemTypeName, systemTypeOrder, isSystemType } from '../src/domain/systemTypes.js';

const types = SYSTEM_TYPES;

const system = (name, extra = {}) => ({
  id: name.toLowerCase(), name, category: null, teamId: null, teamName: null, ...extra,
});

describe('the vocabulary', () => {
  it('says what nobody has said, rather than guessing', () => {
    assert.equal(systemTypeName(null), 'not said');
    assert.equal(systemTypeName(''), 'not said');
  });

  it('keeps "something else" as a decision somebody can make', () => {
    // Not the same fact as nobody having looked, and the two must never
    // read the same.
    assert.equal(systemTypeName('other'), 'Something else');
    assert.ok(isSystemType('other'));
  });

  it('does not pretend to know a key it has never heard of', () => {
    assert.equal(systemTypeName('blockchain'), 'an unknown kind');
    assert.equal(isSystemType('blockchain'), false);
  });

  it('sorts the unclassified last, and the unknown just before it', () => {
    assert.ok(systemTypeOrder('psa') < systemTypeOrder('other'));
    assert.ok(systemTypeOrder('other') < systemTypeOrder('blockchain'));
    assert.ok(systemTypeOrder('blockchain') < systemTypeOrder(null));
  });
});

describe('alphabetical', () => {
  it('ignores how somebody typed it', () => {
    const sorted = byName([system('unifi'), system('Halo'), system('Xero')]);
    assert.deepEqual(sorted.map((s) => s.name), ['Halo', 'unifi', 'Xero']);
  });

  it('leaves the caller their own array', () => {
    const given = [system('Zed'), system('Alpha')];
    byName(given);
    assert.deepEqual(given.map((s) => s.name), ['Zed', 'Alpha']);
  });
});

describe('what is shown', () => {
  const systems = [
    system('Halo', { category: 'psa', teamId: 't1', teamName: 'Service Desk' }),
    system('Ninja', { category: 'rmm', teamId: 't1', teamName: 'Service Desk' }),
    system('Xero', { category: 'finance', teamId: 't2', teamName: 'Accounts & Finance' }),
    system('Old thing', { retiredAt: '2026-01-01' }),
    system('Unfiled'),
  ];

  it('leaves the retired out unless they are asked for', () => {
    assert.deepEqual(filterSystems(systems, {}).map((s) => s.name),
      ['Halo', 'Ninja', 'Unfiled', 'Xero']);
    assert.ok(filterSystems(systems, { showRetired: true }).some((s) => s.name === 'Old thing'));
  });

  it('comes back alphabetical whatever order it went in', () => {
    const names = filterSystems([...systems].reverse(), {}).map((s) => s.name);
    assert.deepEqual(names, ['Halo', 'Ninja', 'Unfiled', 'Xero']);
  });

  it('treats several values in one menu as an or', () => {
    const found = filterSystems(systems, { category: ['psa', 'finance'] });
    assert.deepEqual(found.map((s) => s.name), ['Halo', 'Xero']);
  });

  it('treats two menus as an and', () => {
    assert.deepEqual(
      filterSystems(systems, { category: ['psa'], teamId: ['t2'] }).map((s) => s.name),
      [],
    );
  });

  it('makes "nobody has said" something you can ask for', () => {
    // The job on the day this shipped: fourteen systems and nobody had
    // classified any of them.
    assert.deepEqual(filterSystems(systems, { category: ['none'] }).map((s) => s.name),
      ['Unfiled']);
    assert.deepEqual(filterSystems(systems, { teamId: ['none'] }).map((s) => s.name),
      ['Unfiled']);
  });

  it('searches the vendor and the purpose, not only the name', () => {
    const list = [system('Ninja', { vendor: 'NinjaOne', purpose: 'Patching and remote support' })];
    assert.equal(filterSystems(list, { q: 'patching' }).length, 1);
    assert.equal(filterSystems(list, { q: 'ninjaone' }).length, 1);
    assert.equal(filterSystems(list, { q: 'firewall' }).length, 0);
  });

  it('knows whether anything is being asked of it', () => {
    assert.equal(filtering({}), false);
    assert.equal(filtering({ q: '  ' }), false);
    assert.equal(filtering({ category: ['psa'] }), true);
    // Showing the retired is not a filter. It widens the list rather
    // than narrowing it, so Clear has nothing to do about it.
    assert.equal(filtering({ showRetired: true }), false);
  });
});

describe('the counts beside each menu', () => {
  const systems = [
    system('Halo', { category: 'psa', teamId: 't1', teamName: 'Service Desk' }),
    system('Ninja', { category: 'rmm', teamId: 't1', teamName: 'Service Desk' }),
    system('Unfiled'),
    system('Old thing', { category: 'psa', retiredAt: '2026-01-01' }),
  ];

  it('counts what is on the screen, not what is in the table', () => {
    const tally = tallySystems(systems, { types });
    assert.equal(tally.total, 3);
    assert.equal(tally.retired, 1);
    assert.equal(tally.types.find((t) => t.value === 'psa').count, 1);
  });

  it('counts the retired one once it is being shown', () => {
    const tally = tallySystems(systems, { types, showRetired: true });
    assert.equal(tally.types.find((t) => t.value === 'psa').count, 2);
  });

  it('names the pile nobody has classified and sorts it last', () => {
    const tally = tallySystems(systems, { types });
    assert.equal(tally.types.at(-1).value, 'none');
    assert.equal(tally.types.at(-1).name, 'Not said');
    assert.equal(tally.teams.at(-1).value, 'none');
  });
});

describe('filed by type', () => {
  it('uses the vocabulary order, not the alphabet', () => {
    const groups = groupByType([
      system('Xero', { category: 'finance' }),
      system('Halo', { category: 'psa' }),
    ], types);
    assert.deepEqual(groups.map((g) => g.key), ['psa', 'finance']);
  });

  it('puts the unclassified at the end and says so in words', () => {
    const groups = groupByType([
      system('Unfiled'),
      system('Halo', { category: 'psa' }),
    ], types);
    assert.deepEqual(groups.map((g) => g.key), ['psa', 'none']);
    assert.equal(groups.at(-1).name, 'Nobody has said what kind');
  });

  it('keeps the rows it was given in the order it was given them', () => {
    const groups = groupByType(
      byName([system('Ninja', { category: 'psa' }), system('Halo', { category: 'psa' })]),
      types,
    );
    assert.deepEqual(groups[0].systems.map((s) => s.name), ['Halo', 'Ninja']);
  });
});

describe('the line above the list', () => {
  const systems = [
    system('Halo', { category: 'psa' }),
    system('Ninja', { category: 'rmm' }),
    system('Old thing', { retiredAt: '2026-01-01' }),
  ];

  it('says what is hidden, because a count with a hidden half is a lie', () => {
    assert.equal(summarise(systems, {}, 2), '2 systems, 1 retired and not shown.');
  });

  it('says how many of what when a filter is on', () => {
    assert.equal(summarise(systems, { category: ['psa'] }, 1),
      '1 of 2 systems, 1 retired and not shown.');
  });

  it('counts the retired into the whole once they are shown', () => {
    assert.equal(summarise(systems, { showRetired: true }, 3),
      '3 systems, 1 of them retired.');
  });

  it('says so plainly when there is nothing at all', () => {
    assert.equal(summarise([], {}), 'No systems yet.');
  });
});
