// Recording a failure that has nowhere to go. A database test, gated on
// DATABASE_URL, because what is being tested is the upsert.
//
// Found in production on 08/12/2026. recordError was an UPDATE alone, so
// a client with no domain_authentication row yet matched nothing and the
// error was dropped on the floor. That is exactly the case that matters:
// a connector failing BEFORE it has ever succeeded is the one with no
// row, and it is the one nobody finds out about.
//
// The EasyDMARC sync had failed for all twelve joined clients every
// night since at least the 5th, and the client screens said
// "read: false, lastError: null", which reads as nobody having got round
// to it rather than as something broken.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('a failure with no reading to attach it to', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let store;
  let tenantId;
  let clientId;
  let otherClientId;

  before(async () => {
    db = await import('../src/db.js');
    store = await import('../src/stores/domainAuthStore.js');
    const tag = randomUUID().slice(0, 8);
    const t = await db.query(
      'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id',
      [`DA test ${tag}`, `da-test-${tag}`],
    );
    tenantId = t.rows[0].id;
    const c = await db.query(
      'INSERT INTO clients (tenant_id, name) VALUES ($1, $2) RETURNING id',
      [tenantId, `Client ${tag}`],
    );
    clientId = c.rows[0].id;
    const o = await db.query(
      'INSERT INTO clients (tenant_id, name) VALUES ($1, $2) RETURNING id',
      [tenantId, `Other ${tag}`],
    );
    otherClientId = o.rows[0].id;
  });

  after(async () => {
    if (!tenantId) return;
    // clients does not cascade from tenants, so the rows go in order.
    await db.query('DELETE FROM domain_authentication WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM clients WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
  });

  it('is recorded even when nothing has ever been read for that client', async () => {
    // The whole bug. This used to return 0 rows updated and say nothing.
    const row = await store.recordError(
      tenantId, clientId, 'EasyDMARC returned 401 for /v1/domains/overview', 'dmngrp_abc',
    );
    assert.ok(row);
    assert.match(row.lastError, /401/);
    assert.equal(row.externalId, 'dmngrp_abc');
    // Not read is not read. An error must not invent counts.
    assert.equal(row.fetchedAt, null);
    assert.equal(row.domainsTotal, null);

    const found = await store.findForClient(tenantId, clientId);
    assert.match(found.lastError, /401/);
  });

  it('a second failure replaces the first rather than piling up', async () => {
    await store.recordError(tenantId, clientId, 'the organisation could not be read', 'dmngrp_abc');
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM domain_authentication WHERE tenant_id = $1 AND client_id = $2',
      [tenantId, clientId],
    );
    assert.equal(rows[0].n, 1);
    const found = await store.findForClient(tenantId, clientId);
    assert.match(found.lastError, /could not be read/);
  });

  it('a failure with no group to name does not blank the group we knew', async () => {
    await store.recordError(tenantId, clientId, 'could not sign in');
    const found = await store.findForClient(tenantId, clientId);
    assert.equal(found.externalId, 'dmngrp_abc');
  });

  it('a read that works clears the error and fills the counts', async () => {
    await store.record(tenantId, {
      clientId,
      externalId: 'dmngrp_abc',
      externalName: 'Bourkes',
      reading: { domainsTotal: 4, sendingTotal: 2, parkedTotal: 2, rejectCount: 1 },
    });
    const found = await store.findForClient(tenantId, clientId);
    assert.equal(found.lastError, null);
    assert.equal(found.domainsTotal, 4);
    assert.ok(found.fetchedAt);
  });

  it('a later failure keeps the reading it already had', async () => {
    // An old row saying why it is old beats an old row that just looks
    // neglected, and beats a blank one that reads as "no domains".
    await store.recordError(tenantId, clientId, 'EasyDMARC timed out', 'dmngrp_abc');
    const found = await store.findForClient(tenantId, clientId);
    assert.match(found.lastError, /timed out/);
    assert.equal(found.domainsTotal, 4);
    assert.ok(found.fetchedAt);
  });

  it('one client\'s failure is not another\'s', async () => {
    assert.equal(await store.findForClient(tenantId, otherClientId), null);
  });
});
