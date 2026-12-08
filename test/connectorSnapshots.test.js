// What a vendor last said. A database test, gated on DATABASE_URL like the
// others, because what is being tested is the upsert rather than any pure
// rule.
//
// One rule here matters more than the rest and it is enforced in SQL: a
// read that failed must not wipe the answer we already had. Get that wrong
// and the first time Synergy time out, every domain in the system looks
// like one nobody has registered.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('what a vendor last said', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;

  const KIND = 'registrar';
  const PROVIDER = `test-${randomUUID().slice(0, 8)}`;

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/connectorSnapshotStore.js');
    const { rows } = await db.query(
      'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id',
      [`Snapshot test ${PROVIDER}`, `snapshot-test-${PROVIDER}`],
    );
    tenantId = rows[0].id;
  });

  after(async () => {
    if (tenantId) await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.pool?.end?.();
  });

  it('is absent before anybody asks, rather than empty', () => {
    // Absent is not empty: "we have not asked" and "they hold nothing"
    // are opposite facts and the store must not flatten them.
    return store.get(tenantId, KIND, PROVIDER).then((row) => assert.equal(row, null));
  });

  it('keeps what the vendor said', async () => {
    const row = await store.put(tenantId, KIND, PROVIDER, {
      ok: true,
      payload: { domains: [{ name: 'example.com.au' }], certificates: [] },
    });
    assert.equal(row.ok, true);
    assert.equal(row.payload.domains.length, 1);
    assert.equal(row.error, null);
    assert.ok(row.fetchedAt);
  });

  it('replaces rather than piling up', async () => {
    await store.put(tenantId, KIND, PROVIDER, {
      ok: true,
      payload: { domains: [{ name: 'two.com.au' }, { name: 'three.com.au' }] },
    });
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM connector_snapshots WHERE tenant_id = $1 AND provider = $2',
      [tenantId, PROVIDER],
    );
    assert.equal(rows[0].n, 1);
    const row = await store.get(tenantId, KIND, PROVIDER);
    assert.equal(row.payload.domains.length, 2);
  });

  it('a failed read records the failure and keeps the last good answer', async () => {
    const before2 = await store.get(tenantId, KIND, PROVIDER);
    const row = await store.put(tenantId, KIND, PROVIDER, {
      ok: false,
      error: { message: 'Synergy Wholesale timed out' },
    });

    // The failure is recorded...
    assert.equal(row.ok, false);
    assert.match(row.error.message, /timed out/);
    // ...and the answer we had is still the answer we had, with its own
    // fetched-at, so the screen can say "showing the answer from Monday"
    // instead of drawing an outage as an empty registrar.
    assert.equal(row.payload.domains.length, 2);
    assert.equal(
      new Date(row.fetchedAt).toISOString(),
      new Date(before2.fetchedAt).toISOString(),
    );
  });

  it('a read that works clears the failure and moves the date on', async () => {
    const stale = await store.get(tenantId, KIND, PROVIDER);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    const row = await store.put(tenantId, KIND, PROVIDER, {
      ok: true,
      payload: { domains: [{ name: 'four.com.au' }] },
    });
    assert.equal(row.ok, true);
    assert.equal(row.error, null);
    assert.equal(row.payload.domains.length, 1);
    assert.ok(new Date(row.fetchedAt).getTime() > new Date(stale.fetchedAt).getTime());
  });

  it('one tenant cannot read another tenant\'s answer', async () => {
    const { rows } = await db.query(
      'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id',
      [`Snapshot other ${PROVIDER}`, `snapshot-other-${PROVIDER}`],
    );
    const otherId = rows[0].id;
    try {
      assert.equal(await store.get(otherId, KIND, PROVIDER), null);
    } finally {
      await db.query('DELETE FROM tenants WHERE id = $1', [otherId]);
    }
  });
});

describe('a connector that has never worked', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;
  const KIND = 'registrar';
  const PROVIDER = `never-${randomUUID().slice(0, 8)}`;

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/connectorSnapshotStore.js');
    const { rows } = await db.query(
      'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id',
      [`Never test ${PROVIDER}`, `never-test-${PROVIDER}`],
    );
    tenantId = rows[0].id;
  });

  after(async () => {
    if (tenantId) await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
  });

  it('a failed read with nothing stored writes no row', async () => {
    // Otherwise the row carries a fetched-at with no answer behind it,
    // and a fetched-at is the screen's promise that what you are looking
    // at came from somewhere at that moment. Never read stays never read
    // until a read works.
    const row = await store.put(tenantId, KIND, PROVIDER, {
      ok: false,
      error: { message: 'no credentials' },
    });
    assert.equal(row, null);
    assert.equal(await store.get(tenantId, KIND, PROVIDER), null);
  });
});
