import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import { asAgreements } from '../src/connectors/halo/haloConnector.js';

// Glyn, 07/12/2026: "other msps might use connectwise etc so dont rely on
// the psa for this. the mappings help."
//
// So the shaping that turns one vendor's agreements into the shape the plan
// map reads is the seam, and it is the thing worth a test. Halo is the only
// connector written so far; these are the rules the next one has to meet.

const contract = (over = {}) => ({
  haloId: 518,
  clientHaloId: 1752,
  agreementTypeId: 1,
  agreementType: 'Managed Services Agreement',
  agreementSubtype: 5,
  agreementSubtypeName: 'MSP - Complete',
  labourType: 'Fixed',
  active: true,
  status: 'Active',
  ...over,
});

describe('a PSA agreement, in the shape the plan map reads', () => {
  test('every key comes back as text, whatever the vendor numbers it', () => {
    const [row] = asAgreements([contract()]);
    assert.equal(row.externalId, '518');
    assert.equal(row.clientExternalId, '1752');
    assert.equal(row.typeKey, '1');
    assert.equal(row.subtypeKey, '5');
    assert.equal(row.typeName, 'Managed Services Agreement');
    assert.equal(row.subtypeName, 'MSP - Complete');
  });

  test('a subtype of zero is a key, not a gap', () => {
    // Halo uses 0 for a real contract type. Anything that treats it as
    // falsy maps those agreements to the wrong plan or to none.
    const [row] = asAgreements([contract({ agreementTypeId: 0, agreementSubtype: 0 })]);
    assert.equal(row.typeKey, '0');
    assert.equal(row.subtypeKey, '0');
  });

  test('no subtype at all stays null, because that is its own mapping', () => {
    const [row] = asAgreements([contract({ agreementSubtype: null })]);
    assert.equal(row.subtypeKey, null);
    assert.equal(row.subtypeName, null);
  });

  test('a name the PSA would not give us is null, not a blank or an id', () => {
    const [row] = asAgreements([contract({ agreementType: null, agreementSubtypeName: null })]);
    assert.equal(row.typeName, null, 'absent is not empty: the screen says so itself');
    assert.equal(row.subtypeName, null);
    assert.equal(row.typeKey, '1', 'and the key still works, which is what matters');
  });

  test('active is a boolean, never whatever the vendor happened to send', () => {
    assert.equal(asAgreements([contract({ active: 'yes' })])[0].active, false);
    assert.equal(asAgreements([contract({ active: true })])[0].active, true);
  });

  test('nothing in comes back as nothing out', () => {
    assert.deepEqual(asAgreements([]), []);
    assert.deepEqual(asAgreements(), []);
  });
});

describe('the mapping key', () => {
  // Mirrors pairKey in planService: the provider plus its own two keys,
  // never the names, so renaming a subtype in the PSA keeps its mapping.
  const pairKey = (typeKey, subtypeKey) => `${typeKey ?? ''}::${subtypeKey ?? ''}`;

  test('a renamed subtype keeps its mapping', () => {
    const before = asAgreements([contract()])[0];
    const after = asAgreements([contract({ agreementSubtypeName: 'MSP Complete (2027)' })])[0];
    assert.equal(
      pairKey(before.typeKey, before.subtypeKey),
      pairKey(after.typeKey, after.subtypeKey),
    );
  });

  test('the same subtype under a different agreement type is a different thing', () => {
    // The reason both halves are in the key. Subtype 1 sits on hosting and
    // on managed services agreements alike, and mapping on the subtype alone
    // would put half the book on Legacy Premium.
    const managed = asAgreements([contract({ agreementTypeId: 1, agreementSubtype: 1 })])[0];
    const hosting = asAgreements([contract({ agreementTypeId: 4, agreementSubtype: 1 })])[0];
    assert.notEqual(
      pairKey(managed.typeKey, managed.subtypeKey),
      pairKey(hosting.typeKey, hosting.subtypeKey),
    );
  });

  test('no type and no subtype is still one definite key', () => {
    const [row] = asAgreements([contract({ agreementTypeId: null, agreementSubtype: null })]);
    assert.equal(pairKey(row.typeKey, row.subtypeKey), '::');
  });
});
