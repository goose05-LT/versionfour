// Joining a client to the Halo client it is.
//
// Glyn, 26/11/2026: "someone might add a client manually and link later
// when they move to HaloPSA." So the case under test is the ordinary
// one: a client typed in here first, and the PSA record arriving after.
//
// A database test, gated on DATABASE_URL like the others, because what
// is being tested is the SQL and the uniqueness around it.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('joining a client to Halo', { skip: live ? false : 'no DATABASE_URL' }, () => {
  const HALO_ID = 975310;
  let db;
  let clientStore;
  let tenantId;
  let typedId;
  let otherId;

  before(async () => {
    db = await import('../src/db.js');
    clientStore = await import('../src/stores/clientStore.js');

    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`halolink-${Date.now()}`, 'Halo Link Test'],
    )).rows[0].id;

    // Typed in by a person, before anybody had a PSA record for them.
    typedId = (await db.query(
      `INSERT INTO clients (tenant_id, name, status, source)
       VALUES ($1, 'Zed Typed In Pty Ltd', 'active', 'hand') RETURNING id`,
      [tenantId],
    )).rows[0].id;

    otherId = (await db.query(
      `INSERT INTO clients (tenant_id, name, status, source)
       VALUES ($1, 'Zed Somebody Else', 'active', 'hand') RETURNING id`,
      [tenantId],
    )).rows[0].id;
  });

  after(async () => {
    if (!tenantId) return;
    await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    await db.closePool();
  });

  it('keeps saying it was typed in', async () => {
    const before_ = await clientStore.findById(tenantId, typedId);
    const linked = await clientStore.setHaloLink(tenantId, typedId, HALO_ID, before_.version);
    assert.equal(linked.haloId, HALO_ID);
    // Where the row came from is a fact about the past and does not
    // change because somebody pointed it at a PSA record today.
    assert.equal(linked.source, 'hand');
  });

  it('is now in the import, which is the point and the cost', async () => {
    // The warning on screen, proven: from here Halo's name wins. That
    // is why the screen says so before anybody agrees to it.
    await clientStore.applyImportPlan(tenantId, {
      create: [],
      update: [{
        client: {
          haloId: HALO_ID,
          name: 'Zed Typed In Pty Ltd, as Halo spells it',
          topLevelId: 482,
          topLevelName: 'Managed Services - Corporate Clients',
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
        status: 'active',
      }],
      unchanged: [],
    });

    const now = await clientStore.findById(tenantId, typedId);
    assert.equal(now.name, 'Zed Typed In Pty Ltd, as Halo spells it');
    assert.equal(now.topLevelName, 'Managed Services - Corporate Clients');
    assert.ok(now.lastSyncedAt, 'and it now has a sync date it can show');
  });

  it('refuses to be two clients at once, and says whose it is', async () => {
    const other = await clientStore.findById(tenantId, otherId);
    await assert.rejects(
      () => clientStore.setHaloLink(tenantId, otherId, HALO_ID, other.version),
      (err) => {
        assert.equal(err.name, 'ConflictError');
        // A unique index violation is true and unreadable. The point of
        // checking first is that the message can name the other client.
        assert.match(err.message, /already Zed Typed In Pty Ltd, as Halo spells it here/);
        return true;
      },
    );
    const unchanged = await clientStore.findById(tenantId, otherId);
    assert.equal(unchanged.haloId, null);
  });

  it('refuses a stale version', async () => {
    const now = await clientStore.findById(tenantId, typedId);
    await assert.rejects(
      () => clientStore.setHaloLink(tenantId, typedId, 111222, now.version - 1),
      /changed by somebody else/i,
    );
  });

  it('can be unlinked, and the client stays exactly where it was', async () => {
    const now = await clientStore.findById(tenantId, typedId);
    const unlinked = await clientStore.setHaloLink(tenantId, typedId, null, now.version);
    assert.equal(unlinked.haloId, null);
    // Unlinking is not undoing. What the import already wrote stays,
    // because deleting a pile of records is not a decision a mapping
    // gets to make.
    assert.equal(unlinked.name, 'Zed Typed In Pty Ltd, as Halo spells it');
    assert.ok(unlinked.lastSyncedAt);
  });

  it('frees the Halo id for the client that really is it', async () => {
    const other = await clientStore.findById(tenantId, otherId);
    const linked = await clientStore.setHaloLink(tenantId, otherId, HALO_ID, other.version);
    assert.equal(linked.haloId, HALO_ID);
  });
});
