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

  it('only lets somebody who may create a client create it', () => {
    assert.match(source, /router\.post\('\/self', can\('clients:add'\)/);
  });

  it('matches the Halo search before /:id too', () => {
    // /halo/candidates is two segments, so /:id cannot swallow it, but
    // declaring it below would still be the habit that eventually does.
    const halo = source.indexOf(`router.get('/halo/candidates'`);
    const byId = source.indexOf(`router.get('/:id'`);
    assert.ok(halo > -1 && halo < byId);
  });

  it('only lets somebody who can set clients up say which Halo client it is', () => {
    // It decides whose people and assets arrive under this name, and
    // for a hand written client it hands the name over to Halo. That is
    // setting the import up rather than editing a client, and since
    // 09/12/2026 those are deliberately different permissions.
    assert.match(source, /router\.put\('\/:id\/halo', can\('clients:setup'\)/);
    assert.match(source, /router\.delete\('\/:id\/halo', can\('clients:setup'\)/);
    assert.match(source, /router\.get\('\/halo\/candidates', can\('clients:setup'\)/);
  });

  it('takes a version on both, so two people cannot both be right', () => {
    const link = source.slice(source.indexOf(`router.put('/:id/halo'`));
    assert.match(link.slice(0, 900), /The version is missing/);
    const unlink = source.slice(source.indexOf(`router.delete('/:id/halo'`));
    assert.match(unlink.slice(0, 900), /The version is missing/);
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

  it('refuses to be an imported row', async () => {
    // Migration 041 narrowed this: the halo_id is now allowed, because
    // Lindentech is in Halo and its sites and people are worth pulling.
    // What stays refused is the row claiming it came from Halo. It did
    // not. We made it, we name it, and the link only brings in what
    // hangs off it.
    await assert.rejects(
      () => db.query(`UPDATE clients SET source = 'halo' WHERE id = $1`, [selfId]),
      /clients_self_is_not_imported/,
    );
  });
});

// Linking our own company to the Halo client that is us. The danger
// migration 040 named is real and did not go away: it moved to where
// it can be dealt with, so these tests are the ones that say it was.
describe('our own company, linked to Halo', { skip: live ? false : 'no DATABASE_URL' }, () => {
  const HALO_ID = 987654;
  let db;
  let clientStore;
  let tenantId;
  let selfId;

  before(async () => {
    db = await import('../src/db.js');
    clientStore = await import('../src/stores/clientStore.js');

    const tenant = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`selflink-${Date.now()}`, 'Self Link Test'],
    )).rows[0];
    tenantId = tenant.id;
    selfId = (await clientStore.createSelf(tenantId, { name: 'Zed Link Test Company' })).id;
  });

  after(async () => {
    if (!tenantId) return;
    await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    await db.closePool();
  });

  it('can be linked, and stays ours', async () => {
    const before = await clientStore.findSelf(tenantId);
    const linked = await clientStore.setHaloLink(tenantId, selfId, HALO_ID, before.version);
    assert.equal(linked.haloId, HALO_ID);
    assert.equal(linked.isSelf, true);
    // The link says where to read from. It does not say where the row
    // came from, so the source is untouched.
    assert.equal(linked.source, 'self');
  });

  it('is still not offered to the import', async () => {
    // The whole point. A halo_id is what the matcher works on, so a
    // linked self row is exactly the one that would be renamed,
    // restated or reported missing by a sync at 3am.
    const rows = await clientStore.listForImport(tenantId);
    assert.ok(!rows.some((r) => r.id === selfId));
  });

  it('is in the list things are pulled into', async () => {
    const rows = await clientStore.listForPull(tenantId);
    const us = rows.find((r) => r.id === selfId);
    assert.ok(us, 'our own company is swept for contacts, sites and assets');
    assert.equal(us.haloId, HALO_ID);
    assert.equal(us.isSelf, true);
  });

  it('is not swept for before anybody has linked it', async () => {
    // A self row with no halo_id has nothing to ask Halo about, and
    // asking anyway is a sweep for null.
    const other = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`selfnolink-${Date.now()}`, 'Self No Link Test'],
    )).rows[0].id;
    await clientStore.createSelf(other, { name: 'Zed Unlinked Company' });
    const rows = await clientStore.listForPull(other);
    assert.deepEqual(rows, []);
    await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [other]);
    await db.query(`DELETE FROM tenants WHERE id = $1`, [other]);
  });

  it('cannot be renamed by an import that reaches it anyway', async () => {
    // Belt and braces, and the braces are what this tests. The plan is
    // built from listForImport so it should never contain us. If one
    // ever does, the SQL itself refuses.
    await clientStore.applyImportPlan(tenantId, {
      create: [],
      update: [{
        client: {
          haloId: HALO_ID,
          name: 'Renamed By A Sync',
          topLevelId: 156,
          topLevelName: 'Internal Use Only',
          haloInactive: false,
          stopped: 0,
          isVip: false,
          isAccount: false,
          itglueId: null,
          xeroId: null,
          xeroTenantId: null,
          accountsId: null,
          customerType: null,
          customerTypeName: null,
          body: {},
        },
        status: 'inactive',
      }],
      unchanged: [],
    });

    const after = await clientStore.findById(tenantId, selfId);
    assert.equal(after.name, 'Zed Link Test Company');
    assert.equal(after.status, 'active');
    // And the last-synced touch leaves it alone too: the client record
    // is never confirmed against Halo, so a date here would be a sync
    // that did not happen.
    assert.equal(after.lastSyncedAt, null);
  });

  it('can be unlinked, and what was pulled is left alone', async () => {
    const before = await clientStore.findSelf(tenantId);
    const unlinked = await clientStore.setHaloLink(tenantId, selfId, null, before.version);
    assert.equal(unlinked.haloId, null);
    assert.equal(unlinked.isSelf, true);
    const rows = await clientStore.listForPull(tenantId);
    assert.ok(!rows.some((r) => r.id === selfId));
  });
});
