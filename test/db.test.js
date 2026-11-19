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
    await closePool();
  });

  const newEmail = () => `test-${randomUUID()}@versionfour.invalid`;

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
