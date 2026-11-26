// The tenant's own company must never appear in a client list.
//
// This is a database test, gated on DATABASE_URL like the others,
// because the thing being tested is the SQL. A self row that leaks is
// us in a list we are meant to be outside, and nobody notices a count
// that is one too high: it needs a test rather than a convention.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

// Two things about the routes that no amount of care remembers a year
// from now, and both fail quietly rather than loudly.
describe('the self routes', () => {
  const source = fs.readFileSync(new URL('../src/clients/routes.js', import.meta.url), 'utf8');

  it('matches /self before /:id', () => {
    // Otherwise "self" is taken for a client id and the page 404s, or
    // worse, the database is asked for a client whose id is a word.
    const self = source.indexOf(`router.get('/self'`);
    const byId = source.indexOf(`router.get('/:id'`);
    assert.ok(self > -1, 'there is a /self route');
    assert.ok(byId > -1, 'there is a /:id route');
    assert.ok(self < byId, '/self is declared first');
  });

  it('only lets an administrator create it', () => {
    assert.match(source, /router\.post\('\/self', requireAdmin/);
  });
});

describe('the self client', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let clientStore;
  let searchStore;
  let tenantId;
  let selfId;
  let ordinaryId;

  before(async () => {
    db = await import('../src/db.js');
    clientStore = await import('../src/stores/clientStore.js');
    searchStore = await import('../src/stores/searchStore.js');

    // A tenant of its own, so nothing here can disturb real data and
    // nothing real can make the assertions pass by accident.
    const tenant = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`selftest-${Date.now()}`, 'Self Test'],
    )).rows[0];
    tenantId = tenant.id;

    const self = await clientStore.createSelf(tenantId, { name: 'Zed Self Test Company' });
    selfId = self.id;

    ordinaryId = (await db.query(
      `INSERT INTO clients (tenant_id, name, status, source)
       VALUES ($1, 'Zed Ordinary Client', 'active', 'halo') RETURNING id`,
      [tenantId],
    )).rows[0].id;
  });

  after(async () => {
    if (!tenantId) return;
    await db.query('DELETE FROM clients WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.closePool();
  });

  it('is not in the client list', async () => {
    const rows = await clientStore.list(tenantId, { limit: 500 });
    const names = rows.map((r) => r.name);
    assert.ok(names.includes('Zed Ordinary Client'), 'the ordinary client is there');
    assert.ok(!names.includes('Zed Self Test Company'), 'the self client is not');
  });

  it('is not in the list when archived clients are asked for either', async () => {
    const rows = await clientStore.list(tenantId, { limit: 500, includeArchived: true });
    assert.ok(!rows.some((r) => r.id === selfId));
  });

  it('is not in a search', async () => {
    const found = await searchStore.search(tenantId, 'Zed', { perType: 20 });
    const clients = found.clients ?? found;
    assert.ok(!JSON.stringify(clients).includes('Zed Self Test Company'));
  });

  it('is not in the counts', async () => {
    const counts = await clientStore.counts(tenantId);
    assert.equal(counts.total, 1, 'one client, not two');
  });

  it('is not offered to the import', async () => {
    // The dangerous one. A Halo client of the same name could
    // otherwise match it, and a sync would take it over at 3am.
    const rows = await clientStore.listForImport(tenantId);
    assert.ok(!rows.some((r) => r.id === selfId));
  });

  it('can still be found on purpose', async () => {
    const self = await clientStore.findSelf(tenantId);
    assert.equal(self.id, selfId);
    // And opened like any other client, which is the entire reason it
    // is a clients row.
    const byId = await clientStore.findById(tenantId, selfId);
    assert.equal(byId.isSelf, true);
  });

  it('refuses a second one', async () => {
    await assert.rejects(
      () => clientStore.createSelf(tenantId, { name: 'Another Us' }),
      /duplicate key|unique/i,
      'two answers to who we are is not a state to allow',
    );
  });

  it('refuses to be an imported client', async () => {
    await assert.rejects(
      () => db.query(
        `UPDATE clients SET halo_id = 999999 WHERE id = $1`, [selfId],
      ),
      /clients_self_is_not_imported/,
      'a self row with a halo_id would be claimed by a sync',
    );
  });
});
