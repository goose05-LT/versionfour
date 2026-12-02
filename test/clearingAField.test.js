// Clearing a field, and leaving it alone, are different instructions.
//
// This is a database test, gated on DATABASE_URL like the others,
// because the thing being tested is the SQL. COALESCE reads a null as
// "say nothing about this column", so a store written with it cannot be
// told to empty a field: the edit form sends `url: null` for a box
// somebody has cleared, and the old address comes back.
//
// That failed silently, which is why it needs a test rather than care.
// Nothing on the screen said no. The address simply reappeared, and the
// person who cleared it had no reason to look again.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('clearing a field', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/accountabilityStore.js');

    // A tenant of its own, so nothing here can disturb real data and
    // nothing real can make the assertions pass by accident.
    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`cleartest-${Date.now()}`, 'Clearing Test'],
    )).rows[0].id;
  });

  after(async () => {
    if (!tenantId) return;
    await db.query('DELETE FROM systems WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM teams WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.closePool();
  });

  const aSystem = (extra = {}) => store.createSystem(tenantId, {
    key: `k${Math.random().toString(36).slice(2, 10)}`,
    name: 'Test System',
    vendor: 'Test Vendor',
    purpose: 'Being tested',
    url: 'https://before.example',
    ...extra,
  });

  it('empties the address when the address is sent as null', async () => {
    const made = await aSystem();
    const saved = await store.updateSystem(tenantId, made.id, { url: null }, made.version);
    assert.equal(saved.url, null, 'the address is gone');
  });

  it('leaves the address alone when the caller says nothing about it', async () => {
    const made = await aSystem();
    const saved = await store.updateSystem(tenantId, made.id, { name: 'Renamed' }, made.version);
    assert.equal(saved.name, 'Renamed');
    assert.equal(saved.url, 'https://before.example', 'the address was not mentioned, so it stayed');
  });

  it('stores an emptied box as nothing, not as an empty string', async () => {
    // Absent is not empty. Two systems, one with no address and one with
    // an address of '', read the same on every screen and behave
    // differently in every query.
    const made = await aSystem();
    const saved = await store.updateSystem(tenantId, made.id, { url: '   ' }, made.version);
    assert.equal(saved.url, null);
  });

  it('empties the vendor and what it is for, the same way', async () => {
    const made = await aSystem();
    const saved = await store.updateSystem(
      tenantId, made.id, { vendor: null, purpose: '' }, made.version,
    );
    assert.equal(saved.vendor, null);
    assert.equal(saved.purpose, null);
    assert.equal(saved.url, 'https://before.example', 'and leaves the one nobody mentioned');
  });

  it('still keeps the name, which is not a thing you may empty', async () => {
    const made = await aSystem();
    const saved = await store.updateSystem(tenantId, made.id, { url: null }, made.version);
    assert.equal(saved.name, 'Test System');
  });

  it('still refuses an edit made against a version somebody has moved on from', async () => {
    const made = await aSystem();
    await store.updateSystem(tenantId, made.id, { url: null }, made.version);
    await assert.rejects(
      () => store.updateSystem(tenantId, made.id, { url: 'https://after.example' }, made.version),
      /changed/,
    );
  });

  it('empties a team description too, which no screen can reach yet', async () => {
    const team = await store.createTeam(tenantId, {
      key: `t${Math.random().toString(36).slice(2, 10)}`,
      name: 'Test Team',
      description: 'Before',
    });
    const cleared = await store.updateTeam(tenantId, team.id, { description: null }, team.version);
    assert.equal(cleared.description, null);

    const made = await store.createTeam(tenantId, {
      key: `t${Math.random().toString(36).slice(2, 10)}`,
      name: 'Other Team',
      description: 'Kept',
    });
    const renamed = await store.updateTeam(tenantId, made.id, { name: 'Renamed' }, made.version);
    assert.equal(renamed.description, 'Kept', 'a rename does not empty the description');
  });
});
