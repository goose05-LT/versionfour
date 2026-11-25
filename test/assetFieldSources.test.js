// Mapping a vendor field onto one of ours. Pure, so no database.
//
// The shapes here are copied from a probe of the live Halo tenant on
// 24/11/2026, asset 2 and asset type 111 WINDOWS_SERVER. Every quirk that
// is tested is one Halo actually does.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  catalogueFromHaloType,
  coerceImported,
  describeSourceField,
  fieldFromSource,
  importedFieldChanges,
  importedFieldsFor,
  ourTypeFor,
  refusalFor,
  resolveFieldValue,
} from '../src/domain/assetFieldSources.js';

describe('Halo type codes', () => {
  it('maps the codes seen on a real type', () => {
    assert.equal(ourTypeFor('X'), 'text');
    assert.equal(ourTypeFor('D'), 'date');
    assert.equal(ourTypeFor('C'), 'number');
    assert.equal(ourTypeFor('10'), 'longtext');
    assert.equal(ourTypeFor('H'), 'text');
  });

  it('offers a code nobody has seen as text rather than guessing', () => {
    assert.equal(ourTypeFor('Z'), 'text');
    assert.equal(ourTypeFor(' '), 'text');
  });

  it('refuses a password field, and ourTypeFor gives nothing for one', () => {
    assert.match(refusalFor('P'), /password/i);
    assert.equal(ourTypeFor('P'), null);
  });

  it('refuses nothing else', () => {
    for (const code of ['X', 'D', 'C', 'H', '10', 'V', '6', '']) {
      assert.equal(refusalFor(code), null, code);
    }
  });
});

describe('catalogueFromHaloType', () => {
  // Halo sends field ids as floats in this payload: 117.0, not 117.
  const haloType = {
    id: 111,
    name: 'WINDOWS_SERVER',
    fields: [
      { id: 3.0, field_id: 51.0, field_name: 'Model', sequence: 1, keyfield_id: '1', type: 'X' },
      { id: 6.0, field_id: 102.0, field_name: 'OS Version', sequence: 2, keyfield_id: '2', type: 'X' },
      { id: 10.0, field_id: 117.0, field_name: 'Serial Number', sequence: 9, type: 'X' },
      { id: 14.0, field_id: 117.0, field_name: 'Serial Number', sequence: 12, type: 'X' },
      { id: 23.0, field_id: 191.0, field_name: 'Remote Access Password', sequence: 21, type: 'P' },
    ],
  };

  it('reads float ids as whole numbers', () => {
    const rows = catalogueFromHaloType(haloType);
    assert.deepEqual(rows.map((r) => r.sourceFieldId), ['51', '102', '117', '191']);
    assert.equal(rows[0].sourceTypeId, '111');
  });

  it('collapses the field Halo lists twice, keeping the earlier one', () => {
    const rows = catalogueFromHaloType(haloType);
    const serial = rows.filter((r) => r.sourceFieldId === '117');
    assert.equal(serial.length, 1);
    assert.equal(serial[0].sequence, 9);
  });

  it('keeps a key field slot even when the duplicate does not carry it', () => {
    const rows = catalogueFromHaloType({
      id: 7,
      fields: [
        { field_id: 51, field_name: 'Model', sequence: 9, type: 'X' },
        { field_id: 51, field_name: 'Model', sequence: 1, keyfield_id: '1', type: 'X' },
      ],
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].keyFieldSlot, 1);
  });

  it('keeps the password field in the catalogue so it can be refused in view', () => {
    const rows = catalogueFromHaloType(haloType);
    assert.ok(rows.some((r) => r.typeCode === 'P'));
  });

  it('drops a row with no id or no name rather than inventing one', () => {
    const rows = catalogueFromHaloType({
      id: 7,
      fields: [{ field_id: null, field_name: 'Nameless' }, { field_id: 4, field_name: '  ' }],
    });
    assert.deepEqual(rows, []);
  });

  it('returns nothing for a payload with no type id', () => {
    assert.deepEqual(catalogueFromHaloType({ fields: [] }), []);
    assert.deepEqual(catalogueFromHaloType(null), []);
  });
});

describe('describeSourceField', () => {
  it('marks a key field as free, because its value costs no extra call', () => {
    const row = describeSourceField({ sourceFieldId: '51', label: 'Model', typeCode: 'X', keyFieldSlot: 1 });
    assert.equal(row.free, true);
    assert.equal(row.mappable, true);
    assert.equal(row.suggestedType, 'text');
  });

  it('marks everything else as not free', () => {
    const row = describeSourceField({ sourceFieldId: '117', label: 'Serial Number', typeCode: 'X', keyFieldSlot: null });
    assert.equal(row.free, false);
  });

  it('shows a password field with its reason rather than hiding it', () => {
    const row = describeSourceField({ sourceFieldId: '191', label: 'Remote Access Password', typeCode: 'P' });
    assert.equal(row.mappable, false);
    assert.match(row.refusedBecause, /credentials/i);
    assert.equal(row.suggestedType, null);
    // Still on screen. A field nobody can see is one they ask for twice.
    assert.equal(row.label, 'Remote Access Password');
  });
});

describe('fieldFromSource', () => {
  it('makes a field with the type Halo declares', () => {
    const made = fieldFromSource({ label: 'Contract Expires', typeCode: 'D' });
    assert.equal(made.ok, true);
    assert.equal(made.field.label, 'Contract Expires');
    assert.equal(made.field.fieldType, 'date');
    assert.equal(made.field.key, 'contract_expires');
  });

  it('does not collide with a key already taken', () => {
    const made = fieldFromSource({ label: 'Model', typeCode: 'X' }, { taken: ['model'] });
    assert.equal(made.field.key, 'model_2');
  });

  it('refuses a password field here too, not only in the view', () => {
    const made = fieldFromSource({ label: 'Remote Access Password', typeCode: 'P' });
    assert.equal(made.ok, false);
    assert.match(made.error, /password/i);
  });

  it('refuses a name that makes no usable key', () => {
    assert.equal(fieldFromSource({ label: '???', typeCode: 'X' }).ok, false);
    assert.equal(fieldFromSource({ label: '  ', typeCode: 'X' }).ok, false);
  });
});

describe('coerceImported', () => {
  const dateField = { key: 'expires', label: 'Expires', fieldType: 'date' };

  it('reads the day off a Halo timestamp', () => {
    const got = coerceImported(dateField, '2025-08-26T15:47:19');
    assert.deepEqual(got, { present: true, value: '2025-08-26', raw: '2025-08-26T15:47:19' });
  });

  it('records a value it cannot read as a problem rather than inventing a date', () => {
    // warrantyExpirationDate on a real asset: declared as text, holding an
    // epoch in milliseconds.
    const got = coerceImported(dateField, '1796644800000');
    assert.equal(got.present, true);
    assert.equal(got.value, null);
    assert.equal(got.raw, '1796644800000');
    assert.match(got.problem, /date/i);
  });

  it('treats a missing value and an empty string as the same absence', () => {
    assert.deepEqual(coerceImported(dateField, undefined), { present: false });
    assert.deepEqual(coerceImported(dateField, ''), { present: false });
    assert.deepEqual(coerceImported(dateField, '   '), { present: false });
  });

  it('never fails because one of our fields is required', () => {
    const got = coerceImported(
      { key: 'serial', label: 'Serial', fieldType: 'text', required: true }, 'ABC123',
    );
    assert.equal(got.value, 'ABC123');
  });

  it('coerces a number', () => {
    const got = coerceImported({ key: 'cost', label: 'Cost', fieldType: 'number' }, '1200.50');
    assert.equal(got.value, 1200.5);
  });
});

describe('importedFieldsFor', () => {
  const slotsByType = new Map([['111', new Map([[1, '51'], [2, '102'], [3, '145']])]]);
  const sources = [
    {
      source: 'halo',
      sourceFieldId: '51',
      sourceLabel: 'Model',
      field: { key: 'model', label: 'Model', fieldType: 'text' },
    },
    {
      source: 'halo',
      sourceFieldId: '145',
      sourceLabel: 'Purchase Cost',
      field: { key: 'cost', label: 'Cost', fieldType: 'number' },
    },
  ];
  const asset = {
    sourceTypeId: '111',
    keyFields: { 1: 'S2600WFT', 2: 'Windows Server 2019', 3: null },
  };

  it('turns a key field slot into a value for the field mapped to it', () => {
    const got = importedFieldsFor(asset, { slotsByType, sources });
    assert.equal(got.model.value, 'S2600WFT');
    assert.equal(got.model.sourceFieldId, '51');
    assert.equal(got.model.sourceLabel, 'Model');
    assert.equal(got.model.source, 'halo');
  });

  it('leaves a mapped field the vendor did not answer absent, not null', () => {
    const got = importedFieldsFor(asset, { slotsByType, sources });
    // Not fetched and empty are different facts, and an absent key is how
    // the screen tells them apart.
    assert.equal(Object.prototype.hasOwnProperty.call(got, 'cost'), false);
  });

  it('ignores a slot nobody has mapped', () => {
    const got = importedFieldsFor(asset, { slotsByType, sources });
    assert.deepEqual(Object.keys(got), ['model']);
  });

  it('gives nothing for an asset whose Halo type has no catalogue', () => {
    const got = importedFieldsFor({ ...asset, sourceTypeId: '999' }, { slotsByType, sources });
    assert.deepEqual(got, {});
  });

  it('gives nothing when the type has no mappings at all', () => {
    assert.deepEqual(importedFieldsFor(asset, { slotsByType, sources: [] }), {});
  });

  it('records a value it could not read, keeping the raw', () => {
    const got = importedFieldsFor(
      { sourceTypeId: '111', keyFields: { 3: 'not a number' } },
      {
        slotsByType,
        sources: [{
          source: 'halo',
          sourceFieldId: '145',
          sourceLabel: 'Purchase Cost',
          field: { key: 'cost', label: 'Cost', fieldType: 'number' },
        }],
      },
    );
    assert.equal(got.cost.value, null);
    assert.equal(got.cost.raw, 'not a number');
    assert.ok(got.cost.problem);
  });
});

describe('importedFieldChanges', () => {
  it('says nothing when the values match', () => {
    const map = { model: { raw: 'S2600WFT' } };
    assert.deepEqual(importedFieldChanges(map, map), []);
  });

  it('reports a value that moved, so the asset is not called unchanged', () => {
    const changes = importedFieldChanges(
      { model: { raw: 'Old' } }, { model: { raw: 'New' } },
    );
    assert.deepEqual(changes, [{ field: 'field:model', before: 'Old', after: 'New' }]);
  });

  it('reports a field that has just been mapped for the first time', () => {
    const changes = importedFieldChanges({}, { model: { raw: 'S2600WFT' } });
    assert.equal(changes.length, 1);
    assert.equal(changes[0].before, null);
  });

  it('reports a field that stopped coming back', () => {
    const changes = importedFieldChanges({ model: { raw: 'S2600WFT' } }, {});
    assert.equal(changes[0].after, null);
  });

  it('copes with either side missing entirely', () => {
    assert.deepEqual(importedFieldChanges(undefined, undefined), []);
  });
});

describe('resolveFieldValue', () => {
  const field = { key: 'model', label: 'Model', fieldType: 'text' };

  it('shows the imported value when nobody has typed one', () => {
    const got = resolveFieldValue(field, {
      typed: {},
      imported: { model: { value: 'S2600WFT', raw: 'S2600WFT', sourceLabel: 'Model' } },
    });
    assert.equal(got.value, 'S2600WFT');
    assert.equal(got.origin, 'imported');
    assert.equal(got.conflict, null);
  });

  it('lets what a person typed win, and says the two disagree', () => {
    const got = resolveFieldValue(field, {
      typed: { model: 'R640' },
      imported: { model: { value: 'S2600WFT', raw: 'S2600WFT', sourceLabel: 'Model' } },
    });
    assert.equal(got.value, 'R640');
    assert.equal(got.origin, 'typed');
    assert.equal(got.conflict.value, 'S2600WFT');
  });

  it('raises no conflict when the two agree', () => {
    const got = resolveFieldValue(field, {
      typed: { model: 'S2600WFT' },
      imported: { model: { value: 'S2600WFT', raw: 'S2600WFT' } },
    });
    assert.equal(got.origin, 'typed');
    assert.equal(got.conflict, null);
  });

  it('says nothing is known when neither side has a value', () => {
    const got = resolveFieldValue(field, { typed: {}, imported: {} });
    assert.equal(got.value, null);
    assert.equal(got.origin, 'none');
  });

  it('treats a typed false as an answer rather than as nothing', () => {
    const got = resolveFieldValue(
      { key: 'backed_up', label: 'Backed up', fieldType: 'boolean' },
      { typed: { backed_up: false }, imported: {} },
    );
    assert.equal(got.origin, 'typed');
    assert.equal(got.value, false);
  });
});

test('a password field cannot be mapped by any route in this module', () => {
  const row = { sourceFieldId: '191', label: 'Remote Access Password', typeCode: 'P' };
  assert.equal(describeSourceField(row).mappable, false);
  assert.equal(fieldFromSource(row).ok, false);
  assert.equal(ourTypeFor('P'), null);
});
