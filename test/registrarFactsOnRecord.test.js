// Writing the registrar's facts onto a client's domain asset. A database
// test, gated on DATABASE_URL like the others, because what is being
// tested is the SQL rather than any pure rule.
//
// Glyn, 08/12/2026: "What infomration will you write to the domain part
// on the client?"
//
// Until that question the answer was "the name, and nothing else". The
// facts now go into assets.imported_fields, which is a column Halo also
// writes to, and that is the thing worth a test: a registrar read must
// put Synergy's facts in without taking Halo's out, and must not touch
// assets.fields at all, because that column is what somebody typed and
// hand written beats imported.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { registrarImportedFields } from '../src/domain/registrarFacts.js';

const live = Boolean(process.env.DATABASE_URL);

describe('the registrar\'s facts on a client\'s record', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;
  let clientId;
  let typeId;
  let assetId;

  const insert = async (table, cols) => {
    const names = Object.keys(cols);
    const values = Object.values(cols);
    const holes = names.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await db.query(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${holes}) RETURNING *`,
      values,
    );
    return rows[0];
  };

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/assetStore.js');

    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`regtest-${Date.now()}-${randomUUID().slice(0, 4)}`, 'Registrar Test'],
    )).rows[0].id;

    clientId = (await insert('clients', {
      tenant_id: tenantId, name: 'Registrar Test Client', status: 'active', source: 'hand',
    })).id;

    typeId = (await insert('asset_types', {
      tenant_id: tenantId, key: 'domain', name: 'Domain', kind: 'service', sort: 410,
    })).id;
  });

  after(async () => {
    if (!tenantId) return;
    for (const table of ['assets', 'asset_type_fields', 'asset_types', 'clients']) {
      await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    }
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
  });

  it('writes the registrar\'s facts without disturbing Halo\'s', async () => {
    assetId = (await insert('assets', {
      tenant_id: tenantId, client_id: clientId, name: 'regtest.example',
      source: 'synergy', asset_type_id: typeId,
      // A fact Halo already put here, and one somebody typed.
      imported_fields: JSON.stringify({
        serial_number: { value: 'ABC123', raw: 'ABC123', source: 'halo', sourceFieldId: '117' },
      }),
      fields: JSON.stringify({ notes: 'Typed by a person.' }),
    })).id;

    const fields = registrarImportedFields({
      name: 'regtest.example', status: 'ok', expiresOn: '2027-06-01', autoRenew: false,
      idProtect: true, nameServers: ['ns1.example', 'ns2.example'], dnsConfigName: 'DNS Hosting',
    }, { fetchedAt: '2026-12-08T04:00:00.000Z' });

    const saved = await store.replaceImportedFieldsFromSource(tenantId, assetId, 'synergy', fields);

    // Ours went in.
    assert.equal(saved.importedFields.expires_on.value, '2027-06-01');
    assert.equal(saved.importedFields.auto_renew.value, false);
    assert.equal(saved.importedFields.id_protect.value, true);
    // Halo's stayed.
    assert.equal(saved.importedFields.serial_number.value, 'ABC123');
    // And what a person typed was never named by the statement at all.
    assert.deepEqual(saved.fields, { notes: 'Typed by a person.' });
    // Not synced is not up to date: the screen reads this to say when.
    assert.ok(saved.lastSyncedAt);
  });

  it('a thinner read replaces its own facts and still leaves Halo\'s', async () => {
    // The registrar stopped giving detail for this one. Everything of
    // ours goes, because it is no longer something we know, and nothing
    // of Halo's does.
    const saved = await store.replaceImportedFieldsFromSource(
      tenantId, assetId, 'synergy',
      registrarImportedFields({ name: 'regtest.example', detailsMissing: true }),
    );
    assert.equal('expires_on' in saved.importedFields, false);
    assert.equal('auto_renew' in saved.importedFields, false);
    assert.equal(saved.importedFields.registrar.value, 'Synergy Wholesale');
    assert.equal(saved.importedFields.serial_number.value, 'ABC123');
  });

  it('a write with nothing to say still leaves the record readable', async () => {
    const saved = await store.replaceImportedFieldsFromSource(tenantId, assetId, 'synergy', {});
    assert.deepEqual(Object.keys(saved.importedFields), ['serial_number']);
  });

  it('an asset that does not exist is a refusal, not a silent no-op', async () => {
    await assert.rejects(
      () => store.replaceImportedFieldsFromSource(tenantId, randomUUID(), 'synergy', {}),
      /does not exist/,
    );
  });
});
