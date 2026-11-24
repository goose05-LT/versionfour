import assert from 'node:assert/strict';
import test, { describe, it } from 'node:test';

import {
  DELIBERATELY_UNSUGGESTED,
  KINDS,
  SEED_TYPES,
  buildMappingView,
  mappingSummary,
  normaliseTypeName,
  suggestFor,
} from '../src/domain/assetTypes.js';

describe('the seed type list', () => {
  it('has a unique key for every type', () => {
    const keys = SEED_TYPES.map((t) => t.key);
    assert.equal(new Set(keys).size, keys.length);
  });

  it('only uses the three kinds', () => {
    for (const type of SEED_TYPES) {
      assert.ok(KINDS.includes(type.kind), `${type.key} has kind ${type.kind}`);
    }
  });

  // The whole reason kind exists: phase 6 overlays Ninja telemetry onto
  // devices and must never try it on a backup runbook.
  it('keeps documentation records out of the device kind', () => {
    const byKey = Object.fromEntries(SEED_TYPES.map((t) => [t.key, t]));
    assert.equal(byKey.backup_information.kind, 'record');
    assert.equal(byKey.new_user_setup.kind, 'record');
    assert.equal(byKey.domain.kind, 'service');
    assert.equal(byKey.router.kind, 'device');
  });
});

describe('normaliseTypeName', () => {
  it('strips the NMS prefix, which is a monitoring system not a type', () => {
    assert.equal(normaliseTypeName('NMS_ROUTER'), 'router');
    assert.equal(normaliseTypeName('NMS WAP'), 'wap');
  });

  it('flattens the three naming conventions onto one', () => {
    assert.equal(normaliseTypeName('WINDOWS_SERVER'), 'windows server');
    assert.equal(normaliseTypeName('Docking Station'), 'docking station');
    assert.equal(normaliseTypeName('  IP   Phone '), 'ip phone');
  });

  it('survives nothing', () => {
    assert.equal(normaliseTypeName(null), '');
    assert.equal(normaliseTypeName(undefined), '');
  });
});

describe('suggestFor', () => {
  it('suggests Router for both of Halo’s names for it', () => {
    assert.equal(suggestFor('NMS_ROUTER').key, 'router');
    assert.equal(suggestFor('Router').key, 'router');
  });

  it('folds the five server names onto one type', () => {
    for (const name of ['NMS_SERVER', 'WINDOWS_SERVER', 'LINUX_SERVER', 'Print Server']) {
      assert.equal(suggestFor(name).key, 'server', name);
    }
  });

  it('separates a virtual machine from the host it runs on', () => {
    assert.equal(suggestFor('HYPERV_VMM_GUEST').key, 'virtual_machine');
    assert.equal(suggestFor('HYPERV_VMM_HOST').key, 'virtualisation_host');
    assert.equal(suggestFor('VMWARE_VM_GUEST').key, 'virtual_machine');
    assert.equal(suggestFor('VMWARE_VM_HOST').key, 'virtualisation_host');
  });

  it('puts Halo information assets on record types, not device ones', () => {
    assert.equal(suggestFor('Backup Information').key, 'backup_information');
    assert.equal(suggestFor('New User Setup').key, 'new_user_setup');
    assert.equal(suggestFor('Disable User Process').key, 'offboarding_process');
  });

  it('says why it suggested what it did', () => {
    assert.match(suggestFor('NMS_ROUTER').reason, /known Halo name/);
  });

  // Choosing not to guess has to read differently from failing to.
  it('refuses to guess MAC against Macbook, and says that is deliberate', () => {
    const mac = suggestFor('MAC');
    assert.equal(mac.key, null);
    assert.equal(mac.deliberate, true);
    assert.match(mac.reason, /desktop or a laptop/);
    // Macbook is unambiguous, so it is suggested.
    assert.equal(suggestFor('Macbook').key, 'laptop');
  });

  it('refuses the vague Halo catch alls on purpose', () => {
    for (const name of ['NMS_OTHER', 'NMS_APPLIANCE', 'ProjectService', 'Security Products']) {
      const result = suggestFor(name);
      assert.equal(result.key, null, name);
      assert.equal(result.deliberate, true, name);
    }
    assert.ok(Object.keys(DELIBERATELY_UNSUGGESTED).length >= 6);
  });

  it('matches a type Halo renames to something obvious', () => {
    // A name nobody listed, but which normalises onto a real type.
    const result = suggestFor('NMS_FIREWALL');
    assert.equal(result.key, 'firewall');
  });

  it('gives up honestly on something it has never seen', () => {
    const result = suggestFor('Quantum Flux Capacitor');
    assert.equal(result.key, null);
    assert.equal(result.deliberate, undefined);
    assert.match(result.reason, /somebody has to decide/);
  });

  it('handles an empty name', () => {
    assert.equal(suggestFor('').key, null);
    assert.equal(suggestFor(null).key, null);
  });
});

describe('buildMappingView', () => {
  const sourceTypes = [
    { id: 159, name: 'NMS_ROUTER', assetCount: 109 },
    { id: 111, name: 'WINDOWS_SERVER', assetCount: 800 },
    { id: 150, name: 'MAC', assetCount: 40 },
    { id: 134, name: 'Router', assetCount: 5 },
  ];

  it('puts unmapped types first, biggest first', () => {
    const view = buildMappingView(sourceTypes, []);
    assert.equal(view[0].sourceName, 'WINDOWS_SERVER');
    assert.equal(view[0].assetCount, 800);
    assert.ok(view.every((row) => row.mappedTypeKey === null));
  });

  it('pushes a type somebody has already mapped to the bottom', () => {
    const view = buildMappingView(sourceTypes, [
      { sourceId: '111', assetTypeKey: 'server', assetTypeName: 'Server', confirmedAt: new Date() },
    ]);
    assert.equal(view[view.length - 1].sourceName, 'WINDOWS_SERVER');
    assert.equal(view[view.length - 1].confirmed, true);
  });

  it('carries the suggestion and its reasoning for a person to judge', () => {
    const view = buildMappingView(sourceTypes, []);
    const router = view.find((r) => r.sourceName === 'NMS_ROUTER');
    assert.equal(router.suggestedTypeKey, 'router');
    assert.equal(router.suggestedTypeName, 'Router');
    assert.ok(router.suggestionReason.length > 0);
    // A suggestion is never a mapping.
    assert.equal(router.mappedTypeKey, null);
    assert.equal(router.confirmed, false);
  });

  it('marks a deliberate non suggestion as deliberate', () => {
    const view = buildMappingView(sourceTypes, []);
    const mac = view.find((r) => r.sourceName === 'MAC');
    assert.equal(mac.suggestedTypeKey, null);
    assert.equal(mac.deliberatelyUnsuggested, true);
  });

  it('copes with nothing', () => {
    assert.deepEqual(buildMappingView(undefined, undefined), []);
  });
});

describe('excluding a type', () => {
  const sourceTypes = [
    { id: 177, name: 'Workstation Setup', assetCount: 3 },
    { id: 111, name: 'WINDOWS_SERVER', assetCount: 800 },
  ];

  // "Not decided yet" and "decided we do not want this" are opposite facts.
  it('reads as settled, not as still waiting', () => {
    const view = buildMappingView(sourceTypes, [
      { sourceId: '177', excludedAt: new Date(), excludedReason: 'becomes a process in VersionFour' },
    ]);
    const excluded = view.find((r) => r.sourceName === 'Workstation Setup');
    assert.equal(excluded.excluded, true);
    assert.equal(excluded.mappedTypeKey, null);
    assert.match(excluded.excludedReason, /process/);
  });

  it('drops out of the worklist, so the top row is still what matters', () => {
    const view = buildMappingView(sourceTypes, [
      { sourceId: '111', excludedAt: new Date() },
    ]);
    // The big one is excluded, so the small undecided one sorts first.
    assert.equal(view[0].sourceName, 'Workstation Setup');
  });

  it('is counted apart from mapped and from undecided', () => {
    const view = buildMappingView(sourceTypes, [
      { sourceId: '177', excludedAt: new Date() },
    ]);
    const summary = mappingSummary(view);
    assert.equal(summary.excluded, 1);
    assert.equal(summary.mapped, 0);
    assert.equal(summary.unmapped, 1);
    assert.equal(summary.assetsExcluded, 3);
    // The excluded assets are not counted as waiting for a decision.
    assert.equal(summary.assetsUnmapped, 800);
  });

  it('is settled only when nothing is undecided', () => {
    assert.equal(mappingSummary(buildMappingView(sourceTypes, [
      { sourceId: '177', excludedAt: new Date() },
    ])).settled, false);

    assert.equal(mappingSummary(buildMappingView(sourceTypes, [
      { sourceId: '177', excludedAt: new Date() },
      { sourceId: '111', assetTypeKey: 'server', assetTypeName: 'Server', confirmedAt: new Date() },
    ])).settled, true);
  });
});

describe('mappingSummary', () => {
  it('counts assets behind unmapped types, not just the types', () => {
    // 59 unmapped types sounds like a list. 11,000 unmapped assets is the
    // fact somebody actually needs.
    const view = buildMappingView([
      { id: 111, name: 'WINDOWS_SERVER', assetCount: 800 },
      { id: 150, name: 'MAC', assetCount: 40 },
      { id: 134, name: 'Router', assetCount: 5 },
    ], [
      { sourceId: '134', assetTypeKey: 'router', assetTypeName: 'Router', confirmedAt: new Date() },
    ]);
    const summary = mappingSummary(view);
    assert.equal(summary.types, 3);
    assert.equal(summary.mapped, 1);
    assert.equal(summary.unmapped, 2);
    assert.equal(summary.assetsUnmapped, 840);
    assert.equal(summary.assetsMapped, 5);
    // WINDOWS_SERVER has a suggestion waiting; MAC deliberately does not.
    assert.equal(summary.suggestionsWaiting, 1);
  });
});

test('an empty map says nobody has asked, not that everything is decided', () => {
  // Reported by Glyn on 24/11/2026: a tenant that had never run an asset
  // import showed "all decided" above six noughts. Both states have
  // nothing outstanding, and only one of them means anything is done.
  const empty = mappingSummary([]);
  assert.equal(empty.neverAsked, true);
  assert.equal(empty.settled, false);
  assert.equal(empty.types, 0);

  const finished = mappingSummary([
    { sourceId: '1', sourceName: 'PC', assetCount: 4, mappedTypeKey: 'workstation', excluded: false },
  ]);
  assert.equal(finished.neverAsked, false);
  assert.equal(finished.settled, true);
});

test('out-of-band management is one type, not one per vendor', () => {
  // iLO, iDRAC, IPMI, XCC and CIMC are five names for the same idea.
  // Five types would be five mappings per connector for one thing, and
  // the vendor belongs in a field on the type.
  const keys = SEED_TYPES.map((t) => t.key);
  assert.ok(keys.includes('out_of_band_management'));
  for (const vendor of ['ilo', 'idrac', 'ipmi', 'xcc', 'cimc']) {
    assert.ok(!keys.includes(vendor), `${vendor} should not be a type of its own`);
  }
});

test('a meeting room system is a room, and its parts are linked to it', () => {
  assert.ok(SEED_TYPES.some((t) => t.key === 'meeting_room_system'));
});

test('no two seeded types share a key or a sort', () => {
  // A duplicate key makes the seed silently insert one row instead of
  // two, and a duplicate sort makes the list order arbitrary.
  const keys = SEED_TYPES.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, 'duplicate key in SEED_TYPES');
  const sorts = SEED_TYPES.map((t) => t.sort);
  assert.equal(new Set(sorts).size, sorts.length, 'duplicate sort in SEED_TYPES');
});
