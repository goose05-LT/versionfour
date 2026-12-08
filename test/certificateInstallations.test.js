// Where a certificate is installed. A database test, gated on
// DATABASE_URL like the others, because what is being tested is the SQL
// and the constraints rather than any pure rule.
//
// Glyn, 08/12/2026: "I would also like to link SSL certificates to things
// like servers and applications and add notes as to where they are
// installed."
//
// The two rules worth a test are both ones that fail silently otherwise.
// A row has to say where, or it is not a record of where anything is. And
// correcting the wording of a note must not move the date that says when
// somebody last went and checked, because an installation nobody has
// confirmed for two years is a different fact from one confirmed today,
// and the screen says which.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('where a certificate is installed', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;
  let clientId;
  let certId;
  let serverId;
  let certTypeId;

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

  const iso = (value) => (value instanceof Date ? value.toISOString() : String(value));

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/certificateInstallationStore.js');

    // A tenant of its own, so nothing here can disturb real data and
    // nothing real can make an assertion pass by accident.
    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`certtest-${Date.now()}-${randomUUID().slice(0, 4)}`, 'Certificate Test'],
    )).rows[0].id;

    clientId = (await insert('clients', {
      tenant_id: tenantId, name: 'Certificate Test Client', status: 'active', source: 'hand',
    })).id;

    certTypeId = (await insert('asset_types', {
      tenant_id: tenantId, key: 'ssl_certificate', name: 'SSL Certificate',
      kind: 'service', sort: 415,
    })).id;

    certId = (await insert('assets', {
      tenant_id: tenantId, client_id: clientId, name: '*.certtest.example',
      source: 'synergy', asset_type_id: certTypeId,
    })).id;

    serverId = (await insert('assets', {
      tenant_id: tenantId, client_id: clientId, name: 'CERTTEST-WEB01', source: 'hand',
    })).id;
  });

  after(async () => {
    if (!tenantId) return;
    // Children first, because these are real foreign keys.
    for (const table of ['certificate_installations', 'assets', 'asset_types', 'systems', 'clients']) {
      await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    }
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
  });

  it('records a place, and writing it down counts as confirming it', async () => {
    const made = await store.create(tenantId, {
      clientId,
      certificateId: certId,
      installedOnAssetId: serverId,
      note: 'IIS binding on 443. The finance portal drops if this lapses.',
    });
    assert.ok(made.confirmedAt, 'somebody typed this today, so today is when it was known true');

    const [read] = await store.listForCertificate(tenantId, certId);
    assert.equal(read.installedOnAssetName, 'CERTTEST-WEB01', 'named without a second round trip');
    assert.match(read.note, /finance portal/);
  });

  it('reads from the other end, which is the question asked in an outage', async () => {
    const rows = await store.listForInstalledAsset(tenantId, serverId);
    assert.equal(rows.length, 1, 'what breaks when this server’s certificate lapses');
    assert.equal(String(rows[0].certificateId), String(certId));
  });

  it('correcting the wording does not move the date somebody last checked', async () => {
    const [before_] = await store.listForCertificate(tenantId, certId);
    // A full second, because the whole point is that these timestamps are
    // compared and a sub-millisecond gap would pass either way.
    await new Promise((resolve) => { setTimeout(resolve, 1100).unref?.(); });

    const edited = await store.update(tenantId, before_.id, before_.version, {
      note: 'IIS binding on 443. Finance portal depends on it.',
    });
    assert.equal(iso(edited.confirmedAt), iso(before_.confirmedAt),
      'a reword is not somebody having gone and looked');

    const confirmed = await store.update(tenantId, before_.id, edited.version, { confirm: true });
    assert.notEqual(iso(confirmed.confirmedAt), iso(before_.confirmedAt),
      'confirming is its own act and does move it');
    assert.match(confirmed.note, /Finance portal depends/, 'and it keeps the corrected wording');
  });

  it('refuses a stale version rather than overwriting somebody', async () => {
    const [row] = await store.listForCertificate(tenantId, certId);
    await assert.rejects(
      () => store.update(tenantId, row.id, 1, { note: 'from an old tab' }),
      (err) => err.name === 'ConflictError',
    );
  });

  it('refuses a row that does not say where', async () => {
    // Not a validation nicety. A row with no target is not a record of
    // where anything is installed, and it would sit on the screen looking
    // like one.
    await assert.rejects(() => db.query(
      `INSERT INTO certificate_installations (tenant_id, client_id, certificate_id)
       VALUES ($1, $2, $3)`,
      [tenantId, clientId, certId],
    ));
  });

  it('refuses two answers in one row', async () => {
    const systemId = (await insert('systems', {
      tenant_id: tenantId, key: `certtest-${randomUUID().slice(0, 8)}`, name: 'A System',
    })).id;
    await assert.rejects(() => db.query(
      `INSERT INTO certificate_installations
         (tenant_id, client_id, certificate_id, installed_on_asset_id, installed_on_system_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, clientId, certId, serverId, systemId],
    ), 'two facts in one row and nobody can later tell which was meant');
  });

  it('refuses the same certificate twice on the same host', async () => {
    await assert.rejects(() => db.query(
      `INSERT INTO certificate_installations
         (tenant_id, client_id, certificate_id, installed_on_asset_id, note)
       VALUES ($1, $2, $3, $4, 'a second row for the same host')`,
      [tenantId, clientId, certId, serverId],
    ), 'or somebody reads the stale one');
  });

  it('allows a typed location for a server nobody has documented', async () => {
    const made = await store.create(tenantId, {
      clientId,
      certificateId: certId,
      location: 'the old Exchange box in the comms room',
      note: 'nobody has imported it yet',
    });
    assert.equal(made.installedOnAssetId, null);
    assert.match(made.location, /comms room/);
    assert.equal((await store.countsByCertificate(tenantId, [certId])).get(String(certId)), 2);
  });

  it('removing one keeps the row, because what used to be true matters', async () => {
    const rows = await store.listForCertificate(tenantId, certId);
    const target = rows.find((r) => r.location);
    await store.remove(tenantId, target.id, target.version);

    assert.equal((await store.listForCertificate(tenantId, certId)).length, rows.length - 1);
    const { rows: still } = await db.query(
      `SELECT deleted_at FROM certificate_installations WHERE id = $1`, [target.id],
    );
    assert.ok(still[0].deleted_at, 'soft deleted, not gone');
  });

  it('counts nothing for a certificate with no places, without asking the database', async () => {
    assert.equal((await store.countsByCertificate(tenantId, [])).size, 0);
  });
});
