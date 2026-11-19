// Pure tests always run. The database tests are gated on DATABASE_URL and
// skip without it, so npm test is useful on a machine with no Postgres.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { camelKeys, closePool } from '../src/db.js';

describe('camelKeys', () => {
  it('maps snake_case to camelCase', () => {
    assert.deepEqual(camelKeys({ tenant_id: 1, last_synced_at: 2, id: 3 }), {
      tenantId: 1,
      lastSyncedAt: 2,
      id: 3,
    });
  });

  it('handles a digit after the underscore', () => {
    assert.deepEqual(camelKeys({ x5t_value: 1 }), { x5tValue: 1 });
  });

  it('passes null through rather than returning an empty object', () => {
    assert.equal(camelKeys(null), null);
    assert.equal(camelKeys(undefined), null);
  });

  it('keeps values untouched', () => {
    const at = new Date();
    assert.deepEqual(camelKeys({ created_at: at, detail: { a: 1 } }), {
      createdAt: at,
      detail: { a: 1 },
    });
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe('stores against a real database', { skip: !hasDatabase && 'DATABASE_URL is not set' }, () => {
  let migrate;
  let tenantStore;
  let userStore;
  let sessionStore;
  let auditStore;
  let authFlowStore;
  let tenant;
  const created = [];

  before(async () => {
    ({ migrate } = await import('../src/migrate.js'));
    tenantStore = await import('../src/stores/tenantStore.js');
    userStore = await import('../src/stores/userStore.js');
    sessionStore = await import('../src/stores/sessionStore.js');
    auditStore = await import('../src/stores/auditStore.js');
    authFlowStore = await import('../src/stores/authFlowStore.js');

    await migrate({ log: { info: () => {}, warn: () => {} } });
    tenant = await tenantStore.requireBySlug(process.env.TENANT_SLUG ?? 'lindentech');
  });

  after(async () => {
    // Soft delete, because nothing is hard deleted, including test rows.
    for (const user of created) {
      const current = await userStore.findById(tenant.id, user.id).catch(() => null);
      if (current) await userStore.softDelete(tenant.id, current.id, current.version).catch(() => {});
    }
    // Client fixtures go for good, so a second run starts from the same
    // place as the first.
    const { query } = await import('../src/db.js');
    await query('DELETE FROM clients WHERE tenant_id = $1 AND halo_id >= 900000', [tenant.id])
      .catch(() => {});
    await query("DELETE FROM sync_runs WHERE tenant_id = $1 AND kind LIKE 'test_sync_%'", [tenant.id])
      .catch(() => {});
    await query(
      `DELETE FROM connector_credentials WHERE tenant_id = $1 AND provider = 'ninja'`,
      [tenant.id],
    ).catch(() => {});
    await closePool();
  });

  const newEmail = () => `test-${randomUUID()}@versionfour.invalid`;

  // Fixtures clean up after themselves with a hard delete. That is a test
  // concern: the product rule about never hard deleting is about client
  // documentation, not about rows a test invented.
  const TEST_HALO_BASE = 900000 + Math.floor(Math.random() * 90000) * 10;

  // The connector fixtures use ninja, never halo. An earlier version used
  // halo, and running the suite overwrote and then deleted a real set of
  // Halo credentials somebody had saved in the development database. A test
  // must not be able to reach a connector anybody has actually configured.
  const FIXTURE_CONNECTOR = { kind: 'rmm', provider: 'ninja' };

  async function makeUser(overrides = {}) {
    const user = await userStore.create(tenant.id, {
      email: newEmail(),
      name: 'Test User',
      ...overrides,
    });
    created.push(user);
    return user;
  }

  it('seeds exactly one tenant and finds it by slug', async () => {
    assert.ok(tenant.id);
    assert.equal(tenant.slug, process.env.TENANT_SLUG ?? 'lindentech');
    assert.equal((await tenantStore.findBySlug('LINDENTECH'))?.id, tenant.id);
  });

  it('is idempotent: migrating twice applies nothing the second time', async () => {
    const again = await migrate({ log: { info: () => {}, warn: () => {} } });
    assert.deepEqual(again.applied, []);
  });

  it('creates a user and finds it by id and email, case insensitively', async () => {
    const user = await makeUser();
    assert.equal((await userStore.findById(tenant.id, user.id)).email, user.email);
    assert.equal((await userStore.findByEmail(tenant.id, user.email.toUpperCase())).id, user.id);
  });

  it('never returns the password hash or totp secret to a browser', async () => {
    const user = await makeUser({ passwordHash: 'scrypt$1$2$3$4$5$6', totpSecret: 'v1.a.b.c' });
    const shown = userStore.publicUser(await userStore.findById(tenant.id, user.id));
    assert.equal(shown.passwordHash, undefined);
    assert.equal(shown.totpSecret, undefined);
    assert.equal(shown.hasPassword, true);
    // A secret with no confirmation is not a working authenticator.
    assert.equal(shown.hasTotp, false);
  });

  it('refuses a second user with the same address in the same tenant', async () => {
    const user = await makeUser();
    await assert.rejects(() => userStore.create(tenant.id, { email: user.email, name: 'Clash' }));
  });

  it('scopes every read by tenant', async () => {
    const user = await makeUser();
    const otherTenant = randomUUID();
    assert.equal(await userStore.findById(otherTenant, user.id), null);
    assert.equal(await userStore.findByEmail(otherTenant, user.email), null);
  });

  it('refuses an update against a stale version', async () => {
    const user = await makeUser();
    const updated = await userStore.update(tenant.id, user.id, user.version, { name: 'Renamed' });
    assert.equal(updated.name, 'Renamed');
    assert.equal(updated.version, user.version + 1);
    await assert.rejects(
      () => userStore.update(tenant.id, user.id, user.version, { name: 'Renamed again' }),
      (err) => err.name === 'ConflictError',
    );
  });

  it('keeps a soft deleted user out of every lookup', async () => {
    const user = await makeUser();
    await userStore.softDelete(tenant.id, user.id, user.version);
    assert.equal(await userStore.findById(tenant.id, user.id), null);
    assert.equal(await userStore.findByEmail(tenant.id, user.email), null);
    // And the address is free again, because the unique index is qualified.
    const reused = await userStore.create(tenant.id, { email: user.email, name: 'Reused' });
    created.push(reused);
    assert.ok(reused.id);
  });

  it('creates a session, finds it live, and stops finding it once revoked', async () => {
    const user = await makeUser();
    const id = randomUUID();
    await sessionStore.create(tenant.id, {
      id,
      userId: user.id,
      authMethod: 'entra',
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const live = await sessionStore.findLive(id);
    assert.equal(live.userId, user.id);
    assert.equal(live.userEmail, user.email);
    assert.equal(live.revokedAt, null);

    assert.equal(await sessionStore.revoke(id, 'test'), true);
    assert.ok((await sessionStore.findLive(id)).revokedAt);
    // Revoking twice is not an error, and not a second revocation either.
    assert.equal(await sessionStore.revoke(id, 'test'), false);
  });

  it('revokes every session a user holds at once', async () => {
    const user = await makeUser();
    for (let i = 0; i < 3; i += 1) {
      await sessionStore.create(tenant.id, {
        id: randomUUID(),
        userId: user.id,
        authMethod: 'password',
        expiresAt: new Date(Date.now() + 3600_000),
      });
    }
    assert.equal(await sessionStore.revokeAllForUser(tenant.id, user.id, 'suspended'), 3);
    assert.equal(await sessionStore.revokeAllForUser(tenant.id, user.id, 'suspended'), 0);
  });

  it('records an audit row with no actor, which is the interesting case', async () => {
    const action = `test.${randomUUID()}`;
    await auditStore.record({
      tenantId: tenant.id,
      action,
      outcome: 'denied',
      actorLabel: 'nobody@example.invalid',
      detail: { reason: 'no account has been created for this sign in name' },
    });
    const [entry] = await auditStore.list(tenant.id, { action });
    assert.equal(entry.outcome, 'denied');
    assert.equal(entry.actorUserId, null);
    assert.equal(entry.actorLabel, 'nobody@example.invalid');
    assert.equal(entry.detail.reason, 'no account has been created for this sign in name');
  });

  it('pages the audit log newest first, on a cursor that is not a timestamp', async () => {
    const action = `test.${randomUUID()}`;
    for (let i = 0; i < 5; i += 1) {
      await auditStore.record({ tenantId: tenant.id, action, outcome: 'ok', detail: { i } });
    }
    const first = await auditStore.list(tenant.id, { action, limit: 2 });
    assert.equal(first.length, 2);
    assert.equal(first[0].detail.i, 4);
    const next = await auditStore.list(tenant.id, { action, limit: 2, before: first[1].id });
    assert.equal(next[0].detail.i, 2);
  });

  it('consumes an auth flow exactly once, so a callback cannot be replayed', async () => {
    const state = randomUUID();
    await authFlowStore.createFlow(tenant.id, {
      state,
      nonce: 'n',
      codeVerifier: 'v',
      redirectTo: '/',
    });
    assert.equal((await authFlowStore.consumeFlow(state)).nonce, 'n');
    assert.equal(await authFlowStore.consumeFlow(state), null);
  });

  it('encrypts a connector secret at rest and masks it on the way out', async () => {
    const connectorStore = await import('../src/stores/connectorStore.js');
    const { query } = await import('../src/db.js');

    await connectorStore.upsert(tenant.id, {
      kind: 'rmm',
      provider: 'ninja',
      config: { url: 'https://example.invalid', clientId: 'cid', clientSecret: 'the-secret' },
    });

    // What is actually on disk.
    const { rows } = await query(
      `SELECT config FROM connector_credentials WHERE tenant_id = $1 AND provider = 'ninja'`,
      [tenant.id],
    );
    const stored = rows[0].config;
    assert.ok(!JSON.stringify(stored).includes('the-secret'));
    assert.match(stored.clientSecret, /^v1\./);

    // What a screen sees.
    const shown = await connectorStore.findForDisplay(tenant.id, 'rmm', 'ninja');
    assert.equal(shown.config.clientSecret, '********');
    assert.equal(shown.config.clientId, 'cid');

    // What a connector gets.
    const used = await connectorStore.findForUse(tenant.id, 'rmm', 'ninja');
    assert.equal(used.config.clientSecret, 'the-secret');
  });

  it('keeps the stored secret when a write leaves it blank or sends the mask', async () => {
    const connectorStore = await import('../src/stores/connectorStore.js');
    await connectorStore.upsert(tenant.id, {
      kind: 'rmm', provider: 'ninja',
      config: { url: 'https://example.invalid', clientId: 'cid', clientSecret: 'original' },
    });

    // Changing the field next to it must not wipe the secret.
    await connectorStore.upsert(tenant.id, {
      kind: 'rmm', provider: 'ninja',
      config: { clientId: 'changed', clientSecret: '' },
    });
    let used = await connectorStore.findForUse(tenant.id, 'rmm', 'ninja');
    assert.equal(used.config.clientSecret, 'original');
    assert.equal(used.config.clientId, 'changed');

    // The mask coming back means "leave it alone", not "set it to asterisks".
    await connectorStore.upsert(tenant.id, {
      kind: 'rmm', provider: 'ninja',
      config: { clientSecret: '********' },
    });
    used = await connectorStore.findForUse(tenant.id, 'rmm', 'ninja');
    assert.equal(used.config.clientSecret, 'original');
  });

  it('applies an import plan, and never deletes or archives', async () => {
    const clientStore = await import('../src/stores/clientStore.js');
    const { planImport } = await import('../src/domain/clientImport.js');

    const base = (id, overrides = {}) => ({
      id, name: `Test Client ${id}`, toplevel_id: 482,
      toplevel_name: 'Managed Services - Corporate Clients',
      inactive: false, is_account: false, is_vip: false, stopped: 0,
      ...overrides,
    });
    // Fresh ids per run, so the suite is idempotent against a database that
    // keeps what the last run wrote.
    const first = TEST_HALO_BASE + 1;
    const haloIds = [first, first + 1, first + 2];

    // First run: everything is new.
    let plan = planImport(haloIds.map((id) => base(id)), await clientStore.listForImport(tenant.id));
    let result = await clientStore.applyImportPlan(tenant.id, plan);
    assert.equal(result.created, 3);

    let stored = (await clientStore.listForImport(tenant.id))
      .filter((c) => haloIds.includes(c.haloId));
    assert.equal(stored.length, 3);
    assert.ok(stored.every((c) => c.status === 'active'));

    // Second run, nothing changed: no writes, but last_synced_at moves, so a
    // screen can say the client was confirmed rather than merely untouched.
    plan = planImport(haloIds.map((id) => base(id)), await clientStore.listForImport(tenant.id));
    assert.equal(plan.counts.unchanged, 3);
    await clientStore.applyImportPlan(tenant.id, plan);
    const synced = await clientStore.list(tenant.id, { search: `Test Client ${haloIds[0]}` });
    assert.ok(synced[0].lastSyncedAt);

    // Halo marks one inactive: it becomes inactive here, it does not vanish.
    plan = planImport(
      [base(haloIds[0], { inactive: true }), base(haloIds[1]), base(haloIds[2])],
      await clientStore.listForImport(tenant.id),
    );
    await clientStore.applyImportPlan(tenant.id, plan);
    stored = await clientStore.listForImport(tenant.id);
    assert.equal(stored.find((c) => c.haloId === haloIds[0]).status, 'inactive');

    // A person archives one. A later sync must not undo that.
    const toArchive = (await clientStore.listForImport(tenant.id))
      .find((c) => c.haloId === haloIds[1]);
    const full = await clientStore.findById(tenant.id, toArchive.id);
    await clientStore.archive(tenant.id, full.id, full.version, null);

    plan = planImport(
      [base(haloIds[0], { inactive: true }), base(haloIds[1], { name: 'Renamed In Halo' }), base(haloIds[2])],
      await clientStore.listForImport(tenant.id),
    );
    assert.equal(plan.counts.blocked, 1);
    await clientStore.applyImportPlan(tenant.id, plan);
    const stillArchived = await clientStore.findById(tenant.id, full.id);
    assert.equal(stillArchived.status, 'archived');
    assert.equal(stillArchived.name, `Test Client ${haloIds[1]}`);

    // A client vanishing from Halo is reported, never deleted.
    plan = planImport([base(haloIds[0])], await clientStore.listForImport(tenant.id));
    assert.ok(plan.counts.missing >= 1);
    await clientStore.applyImportPlan(tenant.id, plan);
    assert.ok(await clientStore.findById(tenant.id, stored.find((c) => c.haloId === haloIds[2]).id));
  });

  it('refuses a delete until a client is archived, and soft deletes it then', async () => {
    const clientStore = await import('../src/stores/clientStore.js');
    const { planImport } = await import('../src/domain/clientImport.js');

    const raw = {
      id: TEST_HALO_BASE + 100, name: 'Delete Me Ltd', toplevel_id: 482,
      toplevel_name: 'Corporate', inactive: false, is_account: false, is_vip: false,
    };
    await clientStore.applyImportPlan(tenant.id, planImport([raw], []));
    let client = (await clientStore.list(tenant.id, { search: 'Delete Me' }))[0];
    assert.equal(client.status, 'active');

    client = await clientStore.archive(tenant.id, client.id, client.version, null);
    assert.equal(client.status, 'archived');

    await clientStore.softDelete(tenant.id, client.id, client.version);
    assert.equal(await clientStore.findById(tenant.id, client.id), null);
    // The row is still there with deleted_at set, so the trail survives.
    const { rows } = await (await import('../src/db.js')).query(
      'SELECT deleted_at FROM clients WHERE id = $1', [client.id],
    );
    assert.ok(rows[0].deleted_at);
  });

  it('lets exactly one instance claim a day, however many race for it', async () => {
    // The property the whole scheduler rests on. App Service overlaps
    // instances during a deploy, so this race is the normal case.
    const syncRunStore = await import('../src/stores/syncRunStore.js');
    const kind = `test_sync_${randomUUID().slice(0, 8)}`;
    const runDate = '2026-11-20';

    const results = await Promise.all(
      Array.from({ length: 8 }, () => syncRunStore.claimScheduledRun(tenant.id, kind, runDate)),
    );
    const winners = results.filter(Boolean);
    assert.equal(winners.length, 1, 'exactly one claim must succeed');
    assert.equal(winners[0].outcome, 'running');
    assert.equal(winners[0].trigger, 'schedule');

    // And a later attempt on the same day still loses.
    assert.equal(await syncRunStore.claimScheduledRun(tenant.id, kind, runDate), null);
    // While tomorrow is free.
    assert.ok(await syncRunStore.claimScheduledRun(tenant.id, kind, '2026-11-21'));
  });

  it('records a failed run rather than leaving no trace', async () => {
    const syncRunStore = await import('../src/stores/syncRunStore.js');
    const kind = `test_sync_${randomUUID().slice(0, 8)}`;
    const run = await syncRunStore.claimScheduledRun(tenant.id, kind, '2026-11-22');
    await syncRunStore.finish(run.id, {
      outcome: 'error',
      detail: { tookMs: 12 },
      error: 'Halo returned 500',
    });
    const [recorded] = await syncRunStore.list(tenant.id, { kind });
    assert.equal(recorded.outcome, 'error');
    assert.equal(recorded.error, 'Halo returned 500');
    assert.ok(recorded.finishedAt);
  });

  it('releases a run the process died partway through, and frees the day', async () => {
    const syncRunStore = await import('../src/stores/syncRunStore.js');
    const { query } = await import('../src/db.js');
    const kind = `test_sync_${randomUUID().slice(0, 8)}`;
    const runDate = '2026-11-23';

    const run = await syncRunStore.claimScheduledRun(tenant.id, kind, runDate);
    // Backdate it, as a crash three hours ago would look.
    await query(`UPDATE sync_runs SET started_at = now() - interval '3 hours' WHERE id = $1`, [run.id]);

    // Still claimed, so without the release the day is lost forever.
    assert.equal(await syncRunStore.claimScheduledRun(tenant.id, kind, runDate), null);

    const released = await syncRunStore.releaseStale(tenant.id);
    assert.ok(released.some((r) => r.id === run.id));
    await syncRunStore.releaseAbandonedDate(tenant.id, kind, runDate);

    // Claimable again, and the evidence is still there.
    assert.ok(await syncRunStore.claimScheduledRun(tenant.id, kind, runDate));
    const history = await syncRunStore.list(tenant.id, { kind });
    assert.ok(history.some((r) => r.outcome === 'abandoned'));
  });

  it('never blocks a manual run on the day being claimed', async () => {
    const syncRunStore = await import('../src/stores/syncRunStore.js');
    const kind = `test_sync_${randomUUID().slice(0, 8)}`;
    await syncRunStore.claimScheduledRun(tenant.id, kind, '2026-11-24');
    // Somebody pressing the button is not what the once-per-day rule is for.
    const manual = await syncRunStore.startManualRun(tenant.id, kind, null);
    assert.equal(manual.trigger, 'manual');
    assert.equal(manual.runDate, null);
    const second = await syncRunStore.startManualRun(tenant.id, kind, null);
    assert.ok(second.id);
  });

  it('counts TOTP attempts and shuts a challenge down after too many', async () => {
    const user = await makeUser();
    const id = randomUUID();
    await authFlowStore.createChallenge(tenant.id, { id, userId: user.id });
    for (let i = 1; i <= 5; i += 1) {
      const attempt = await authFlowStore.recordChallengeAttempt(id);
      assert.equal(attempt.ok, true, `attempt ${i}`);
    }
    const sixth = await authFlowStore.recordChallengeAttempt(id);
    assert.equal(sixth.ok, false);
    assert.equal(sixth.exhausted, true);
    assert.equal(await authFlowStore.findChallenge(id), null);
  });
});
