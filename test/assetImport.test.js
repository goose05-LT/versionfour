import assert from 'node:assert/strict';
import test, { describe, it } from 'node:test';

import {
  assetName,
  changesBetween,
  normaliseAssetFilter,
  normaliseHaloAsset,
  planAssetImport,
  statusFor,
} from '../src/domain/assetImport.js';

// Shaped like GET /Asset, field names read from the live tenant.
function haloAsset(overrides = {}) {
  return {
    id: 7001,
    inventory_number: 'FXND862',
    key_field: '',
    key_field2: '6.2.9200',
    client_id: 87,
    client_name: 'Dial A Glass Group',
    site_id: 95,
    site_name: 'Main',
    assettype_id: 111,
    assettype_name: 'WINDOWS_SERVER',
    inactive: false,
    criticality: 0,
    business_owner_name: '',
    technical_owner_name: '',
    username: '',
    ninjarmm_id: 0,
    automate_id: 60,
    auvik_device_id: '',
    datto_id: '',
    itglue_url: '',
    colour: '#D33115',
    ...overrides,
  };
}

const clients = new Map([[87, { id: 'client-uuid', name: 'Dial A Glass Group' }]]);
const sites = new Map([[95, { id: 'site-uuid', name: 'Main' }]]);
const typeMap = new Map([['111', { id: 'type-uuid', name: 'Server' }]]);

describe('assetName', () => {
  it('uses the inventory number, which is what a person reads', () => {
    assert.equal(assetName(haloAsset()), 'FXND862');
  });

  it('falls back to key_field when there is no inventory number', () => {
    assert.equal(assetName(haloAsset({ inventory_number: '', key_field: 'SRV-01' })), 'SRV-01');
  });

  // Never invented. An asset with no name says so.
  it('says it is unnamed rather than making something up', () => {
    const name = assetName(haloAsset({ id: 42, inventory_number: '', key_field: '' }));
    assert.equal(name, 'Unnamed asset 42');
  });
});

describe('normaliseHaloAsset', () => {
  it('keeps the vendor type as well as the id', () => {
    const asset = normaliseHaloAsset(haloAsset());
    assert.equal(asset.sourceTypeId, '111');
    assert.equal(asset.sourceTypeName, 'WINDOWS_SERVER');
  });

  // Halo writes 0 into an unset integer id, which is not an id.
  it('reads a zero id field as absent, not as the string zero', () => {
    const asset = normaliseHaloAsset(haloAsset({ ninjarmm_id: 0, automate_id: 60 }));
    assert.equal(asset.ninjaId, null);
    assert.equal(asset.automateId, '60');
  });

  it('reads an empty string id as absent', () => {
    const asset = normaliseHaloAsset(haloAsset({ auvik_device_id: '', datto_id: '  ' }));
    assert.equal(asset.auvikId, null);
    assert.equal(asset.dattoId, null);
  });

  it('carries a populated ninja id, which phase 4 is built on', () => {
    assert.equal(normaliseHaloAsset(haloAsset({ ninjarmm_id: 4412 })).ninjaId, '4412');
  });

  it('refuses a record with no id', () => {
    assert.equal(normaliseHaloAsset({ inventory_number: 'X' }), null);
    assert.equal(normaliseHaloAsset(null), null);
  });

  it('marks an inactive asset inactive rather than dropping it', () => {
    assert.equal(statusFor(normaliseHaloAsset(haloAsset({ inactive: true }))), 'inactive');
  });
});

describe('planAssetImport', () => {
  it('creates an asset and places it at its client and site', () => {
    const plan = planAssetImport([haloAsset()], [], clients, sites, typeMap);
    assert.equal(plan.counts.create, 1);
    const created = plan.create[0].asset;
    assert.equal(created.clientId, 'client-uuid');
    assert.equal(created.siteId, 'site-uuid');
    assert.equal(created.assetTypeId, 'type-uuid');
  });

  it('leaves out an asset whose client is not imported', () => {
    const plan = planAssetImport([haloAsset({ client_id: 999 })], [], clients, sites, typeMap);
    assert.equal(plan.counts.create, 0);
    assert.match(plan.excluded[0].reason, /its client is not imported/);
  });

  it('still imports an asset whose site is not known, without a site', () => {
    const plan = planAssetImport([haloAsset({ site_id: 999 })], [], clients, sites, typeMap);
    assert.equal(plan.counts.create, 1);
    assert.equal(plan.create[0].asset.siteId, null);
  });

  // The rule that keeps the worklist honest.
  it('imports an asset whose type is unmapped, and counts it', () => {
    const plan = planAssetImport(
      [haloAsset({ assettype_id: 150, assettype_name: 'MAC' })],
      [], clients, sites, typeMap,
    );
    assert.equal(plan.counts.create, 1);
    assert.equal(plan.create[0].asset.assetTypeId, null);
    assert.equal(plan.counts.unmappedTypes, 1);
    assert.equal(plan.counts.assetsWithoutType, 1);
    assert.equal(plan.unmappedTypes[0].sourceName, 'MAC');
  });

  it('sorts the unmapped worklist by how many assets sit behind each type', () => {
    const assets = [
      ...Array.from({ length: 5 }, (_, i) => haloAsset({ id: 1 + i, assettype_id: 150, assettype_name: 'MAC' })),
      ...Array.from({ length: 20 }, (_, i) => haloAsset({ id: 100 + i, assettype_id: 148, assettype_name: 'Other Hardware' })),
    ];
    const plan = planAssetImport(assets, [], clients, sites, typeMap);
    assert.equal(plan.unmappedTypes[0].sourceName, 'Other Hardware');
    assert.equal(plan.unmappedTypes[0].count, 20);
    assert.equal(plan.counts.assetsWithoutType, 25);
  });

  it('does nothing when nothing changed', () => {
    const existing = [{ ...normaliseHaloAsset(haloAsset()), status: 'active' }];
    const plan = planAssetImport([haloAsset()], existing, clients, sites, typeMap);
    assert.equal(plan.counts.unchanged, 1);
  });

  it('reports a type change, which is how a Halo recategorisation surfaces', () => {
    const existing = [{ ...normaliseHaloAsset(haloAsset()), status: 'active' }];
    const plan = planAssetImport(
      [haloAsset({ assettype_id: 159, assettype_name: 'NMS_ROUTER' })],
      existing, clients, sites, typeMap,
    );
    assert.equal(plan.counts.update, 1);
    assert.ok(plan.update[0].changes.some((c) => c.field === 'sourceTypeName' && c.after === 'NMS_ROUTER'));
  });

  it('reports a newly populated ninja id', () => {
    const existing = [{ ...normaliseHaloAsset(haloAsset({ ninjarmm_id: 0 })), status: 'active' }];
    const plan = planAssetImport([haloAsset({ ninjarmm_id: 55 })], existing, clients, sites, typeMap);
    assert.ok(plan.update[0].changes.some((c) => c.field === 'ninjaId' && c.after === '55'));
  });

  it('never touches an archived asset', () => {
    const existing = [{ ...normaliseHaloAsset(haloAsset()), status: 'archived' }];
    const plan = planAssetImport(
      [haloAsset({ inventory_number: 'RENAMED' })], existing, clients, sites, typeMap,
    );
    assert.equal(plan.counts.update, 0);
    assert.equal(plan.counts.blocked, 1);
  });

  it('reports an asset that is gone, and never deletes it', () => {
    const existing = [{ ...normaliseHaloAsset(haloAsset()), haloId: 8888, status: 'active' }];
    const plan = planAssetImport([], existing, clients, sites, typeMap);
    assert.equal(plan.counts.missing, 1);
    assert.equal(plan.delete, undefined);
  });

  it('counts assets per vendor type, which drives the mapping screen', () => {
    const assets = [
      haloAsset({ id: 1 }),
      haloAsset({ id: 2 }),
      haloAsset({ id: 3, assettype_id: 159, assettype_name: 'NMS_ROUTER' }),
    ];
    const plan = planAssetImport(assets, [], clients, sites, typeMap);
    assert.equal(plan.typeCounts.get('111'), 2);
    assert.equal(plan.typeCounts.get('159'), 1);
  });

  it('copes with nothing at all', () => {
    const plan = planAssetImport(undefined, undefined, undefined, undefined, undefined);
    assert.equal(plan.counts.fetched, 0);
    assert.equal(plan.counts.create, 0);
  });
});

describe('changesBetween', () => {
  it('names the field, the before and the after', () => {
    const before = { ...normaliseHaloAsset(haloAsset()), status: 'active' };
    const after = normaliseHaloAsset(haloAsset({ inventory_number: 'NEWTAG' }));
    assert.deepEqual(changesBetween(before, after).find((c) => c.field === 'name'),
      { field: 'name', before: 'FXND862', after: 'NEWTAG' });
  });

  it('never proposes a status change away from archived', () => {
    const archived = { ...normaliseHaloAsset(haloAsset()), status: 'archived' };
    const changes = changesBetween(archived, normaliseHaloAsset(haloAsset({ inactive: true })));
    assert.equal(changes.some((c) => c.field === 'status'), false);
  });
});

// --- which assets come in ----------------------------------------------------

test('decommissioned assets are left out by default, and counted', () => {
  // 2,996 of the 7,939 against managed clients are inactive in Halo. That
  // is the difference between an asset list and an archive.
  const clients = new Map([[1, { id: 'c1', name: 'A client' }]]);
  const halo = [
    { id: 10, client_id: 1, inventory_number: 'LIVE', assettype_id: 5, inactive: false },
    { id: 11, client_id: 1, inventory_number: 'GONE', assettype_id: 5, inactive: true },
  ];

  const byDefault = planAssetImport(halo, [], clients, new Map(), new Map());
  assert.equal(byDefault.counts.create, 1);
  assert.ok(byDefault.excluded.some((e) => e.reason === 'inactive in Halo'));

  const withThem = planAssetImport(halo, [], clients, new Map(), new Map(),
    { includeInactive: true });
  assert.equal(withThem.counts.create, 2);
});

test('an asset nobody is bringing in does not swell the type worklist', () => {
  // Counted before the type is looked at, so a decommissioned device does
  // not add a Halo type somebody then has to decide about.
  const clients = new Map([[1, { id: 'c1', name: 'A client' }]]);
  const plan = planAssetImport([
    { id: 11, client_id: 1, inventory_number: 'GONE', assettype_id: 99, assettype_name: 'Old Thing', inactive: true },
  ], [], clients, new Map(), new Map());
  assert.equal(plan.counts.create, 0);
  assert.equal(plan.unmappedTypes.length, 0);
});

test('a rubbish filter falls back rather than letting everything through', () => {
  assert.equal(normaliseAssetFilter({ includeInactive: 'yes' }).includeInactive, false);
  assert.equal(normaliseAssetFilter(null).includeInactive, false);
  assert.equal(normaliseAssetFilter(undefined).includeExcludedTypes, true);
});

test('an excluded vendor type comes in by default and can be turned off', () => {
  // Migration 008 decided an excluded type still imports, flagged, because
  // deleting documentation on the strength of a filing decision is how a
  // documentation platform loses things. The switch makes that a choice.
  const clients = new Map([[1, { id: 'c1', name: 'A client' }]]);
  const halo = [
    { id: 20, client_id: 1, inventory_number: 'KEEP', assettype_id: 5, assettype_name: 'Laptop' },
    { id: 21, client_id: 1, inventory_number: 'FILED', assettype_id: 9, assettype_name: 'Licence' },
  ];
  const excludedTypes = new Set(['9']);

  const byDefault = planAssetImport(halo, [], clients, new Map(), new Map(),
    undefined, excludedTypes);
  assert.equal(byDefault.counts.create, 2);

  const without = planAssetImport(halo, [], clients, new Map(), new Map(),
    { includeExcludedTypes: false }, excludedTypes);
  assert.equal(without.counts.create, 1);
  assert.match(without.excluded[0].reason, /type is excluded: Licence/);
  // And it leaves the mapping worklist alone, same as an inactive one.
  assert.equal(without.unmappedTypes.length, 1);
});

// --- mapped field values, added 24/11/2026 ----------------------------------
//
// key_field, key_field2 and key_field3 on the cheap list call are custom
// field values. Which three they are is per Halo type, which is why the
// plan takes a decorator rather than deciding here.

describe('mapped field values', () => {
  const clients = new Map([[87, { id: 'c1', name: 'Dial A Glass Group' }]]);
  const types = new Map([['111', { id: 't1', name: 'Server' }]]);

  // Stands in for assetService.fieldDecorator, which reads the mappings.
  const decorate = (asset) => ({
    ...asset,
    importedFields: asset.keyFields?.[1]
      ? { model: { value: asset.keyFields[1], raw: asset.keyFields[1], source: 'halo' } }
      : {},
  });


  // The stored row, derived from the same fixture so this is a test about
  // the mapped value and not about every other column agreeing.
  function stored(overrides = {}, importedFields = {}) {
    const a = normaliseHaloAsset(haloAsset(overrides));
    return { ...a, clientId: 'c1', status: 'active', importedFields };
  }

  it('carries the three key field values off the list call', () => {
    const asset = normaliseHaloAsset(haloAsset({
      key_field: 'S2600WFT', key_field2: 'Windows Server 2019', key_field3: '',
    }));
    assert.equal(asset.keyFields[1], 'S2600WFT');
    assert.equal(asset.keyFields[2], 'Windows Server 2019');
    // Halo writes an empty string for not set, and absent is not empty.
    assert.equal(asset.keyFields[3], null);
  });

  it('fills a mapped field on an asset coming in for the first time', () => {
    const plan = planAssetImport(
      [haloAsset({ key_field: 'S2600WFT', assettype_id: 111 })],
      [], clients, new Map(), types, undefined, new Set(), decorate,
    );
    assert.equal(plan.create.length, 1);
    assert.equal(plan.create[0].asset.importedFields.model.value, 'S2600WFT');
  });

  it('counts a changed value as a change, so the asset is not called unchanged', () => {
    const existing = stored({ key_field: 'S2600WFT', assettype_id: 111 },
      { model: { raw: 'Something else' } });
    const plan = planAssetImport(
      [haloAsset({ key_field: 'S2600WFT', assettype_id: 111 })],
      [existing], clients, new Map(), types, undefined, new Set(), decorate,
    );
    assert.equal(plan.unchanged.length, 0);
    assert.equal(plan.update.length, 1);
    assert.ok(plan.update[0].changes.some((c) => c.field === 'field:model'));
  });

  it('leaves an asset alone when the mapped value has not moved', () => {
    const existing = stored({ key_field: 'S2600WFT', assettype_id: 111 },
      { model: { raw: 'S2600WFT' } });
    const plan = planAssetImport(
      [haloAsset({ key_field: 'S2600WFT', assettype_id: 111 })],
      [existing], clients, new Map(), types, undefined, new Set(), decorate,
    );
    assert.equal(plan.unchanged.length, 1);
  });

  it('plans exactly as before when nothing is mapped', () => {
    const withDecorator = planAssetImport(
      [haloAsset({ assettype_id: 111 })], [], clients, new Map(), types,
      undefined, new Set(), (a) => ({ ...a, importedFields: {} }),
    );
    const without = planAssetImport(
      [haloAsset({ assettype_id: 111 })], [], clients, new Map(), types,
    );
    assert.equal(withDecorator.create.length, without.create.length);
    assert.deepEqual(withDecorator.counts, without.counts);
  });
});
