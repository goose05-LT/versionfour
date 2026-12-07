// Who can see which client, asked of a running server.
//
// Glyn, 03/12/2026, asked for three modes. The pure rules are in
// test/entitlement.test.js. This file asks the other half of the
// question, which is whether every route actually applies them.
//
// It runs the real app over a real socket with a real session cookie,
// because the failure this is guarding against is not a rule that is
// wrong. It is a route somebody adds next year that forgets to ask.
// A test that calls the store directly cannot catch that, and this one
// can: it walks every endpoint that returns one client's records and
// asks for a client the signed in person is not allowed to see.
//
// The answer has to be 404 every time, not 403. A 403 says the row is
// real, and the list of Lindentech's clients is worth something on its
// own.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL && process.env.APP_SECRET);

describe('entitlement, end to end', {
  skip: live ? false : 'needs DATABASE_URL and APP_SECRET',
}, () => {
  let db;
  let server;
  let base;
  let cookie;
  let adminCookie;

  let tenantId;
  let mine;      // the client they may see
  let theirs;    // the client they may not
  let site;
  let document_;
  let network;
  let contact;
  let asset;
  let attachment;
  let restrictedUser;
  let adminUser;

  const one = async (sql, params) => (await db.query(sql, params)).rows[0];

  // A signed cookie for a session row, which is how the app knows who
  // is asking. Built the way sign in builds it rather than faked, so
  // the test exercises the real path.
  const signInAs = async (userId) => {
    const { newSessionId, sign } = await import('../src/domain/sessionToken.js');
    const { default: config } = await import('../src/config.js');
    const sessionStore = await import('../src/stores/sessionStore.js');
    const id = newSessionId();
    await sessionStore.create(tenantId, {
      id,
      userId,
      authMethod: 'password',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    return `${config.sessionCookieName}=${encodeURIComponent(sign(id, config.appSecret))}`;
  };

  const ask = async (path, { method = 'GET', body = null, as = null } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: as ?? cookie,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    return { status: response.status, payload };
  };

  before(async () => {
    db = await import('../src/db.js');
    const { createApp } = await import('../src/server.js');
    const stamp = Date.now();

    tenantId = (await one(
      'INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id',
      [`entit-${stamp}`, `entit-${stamp}`],
    )).id;

    const makeClient = async (name, isSelf = false) => (await one(
      `INSERT INTO clients (tenant_id, name, status, source, is_self)
       VALUES ($1, $2, 'active', 'hand', $3) RETURNING id`,
      [tenantId, name, isSelf],
    )).id;

    mine = await makeClient('Allowed Holdings');
    theirs = await makeClient('Forbidden Pty Ltd');
    await makeClient('Our own company', true);

    // Records on the client they may not see. Each one is reachable by
    // its own id on some route, which is exactly what is being tested.
    site = (await one(
      `INSERT INTO sites (tenant_id, client_id, name, status, source)
       VALUES ($1, $2, 'Head office', 'active', 'hand') RETURNING id`,
      [tenantId, theirs],
    )).id;
    document_ = (await one(
      `INSERT INTO documents (tenant_id, client_id, title, kind, scope, status, body)
       VALUES ($1, $2, 'How to get in', 'how-to', 'client', 'current', $3) RETURNING id`,
      [tenantId, theirs, JSON.stringify({ sections: [] })],
    )).id;
    network = (await one(
      `INSERT INTO networks (tenant_id, client_id, name, kind, source)
       VALUES ($1, $2, 'Office LAN', 'subnet', 'hand') RETURNING id`,
      [tenantId, theirs],
    )).id;
    contact = (await one(
      `INSERT INTO client_contacts (tenant_id, client_id, name, source)
       VALUES ($1, $2, 'Their manager', 'hand') RETURNING id`,
      [tenantId, theirs],
    )).id;
    asset = (await one(
      `INSERT INTO assets (tenant_id, client_id, name, status, source)
       VALUES ($1, $2, 'Their firewall', 'active', 'hand') RETURNING id`,
      [tenantId, theirs],
    )).id;

    // A file on the forbidden client's document. The download route
    // finds it by its own id and never sees a client in the URL, so it
    // is exactly the route that would leak if the check were only on
    // the screen that lists them.
    attachment = (await one(
      `INSERT INTO document_attachments
         (tenant_id, document_id, filename, content_type, bytes, size)
       VALUES ($1, $2, 'their-diagram.pdf', 'application/pdf', $3, 5) RETURNING id`,
      [tenantId, document_, Buffer.from('%PDF-')],
    )).id;

    restrictedUser = (await one(
      `INSERT INTO users (tenant_id, email, name, role, status, client_access)
       VALUES ($1, $2, 'Narrow', 'member', 'active', 'only') RETURNING id`,
      [tenantId, `narrow-${stamp}@example.test`],
    )).id;
    await db.query(
      'INSERT INTO user_client_access (tenant_id, user_id, client_id) VALUES ($1, $2, $3)',
      [tenantId, restrictedUser, mine],
    );

    adminUser = (await one(
      `INSERT INTO users (tenant_id, email, name, role, status)
       VALUES ($1, $2, 'Wide', 'admin', 'active') RETURNING id`,
      [tenantId, `wide-${stamp}@example.test`],
    )).id;

    cookie = await signInAs(restrictedUser);
    adminCookie = await signInAs(adminUser);

    const app = createApp({ tenant: { id: tenantId } });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (tenantId) {
      for (const table of [
        'user_client_access', 'sessions', 'audit_log',
        'document_attachments', 'document_versions', 'documents',
        'networks', 'client_contacts',
        'assets', 'sites', 'clients', 'users',
      ]) {
        await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId])
          .catch(() => {});
      }
      await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await db.closePool();
  });

  it('signs the restricted person in at all', async () => {
    const { status, payload } = await ask('/auth/me');
    assert.equal(status, 200);
    assert.equal(payload.user.name, 'Narrow');
  });

  it('lists only the client they may see', async () => {
    const { status, payload } = await ask('/api/clients');
    assert.equal(status, 200);
    assert.deepEqual(payload.clients.map((c) => c.name), ['Allowed Holdings']);
  });

  it('counts only the clients they may see', async () => {
    // A chip saying 2 over a list of 1 is the count the list was
    // keeping back.
    const { payload } = await ask('/api/clients');
    assert.equal(payload.counts.total, 1);
    assert.equal(payload.counts.active, 1);
  });

  it('an unrestricted administrator still sees both', async () => {
    const { payload } = await ask('/api/clients', { as: adminCookie });
    assert.equal(payload.counts.total, 2);
  });

  // The sweep. Every route that returns one client's records, asked
  // for the client this person may not see.
  it('answers 404 on every route into a client they may not see', async () => {
    const routes = [
      ['GET', `/api/clients/${theirs}`],
      ['GET', `/api/documents/clients/${theirs}`],
      ['GET', `/api/documents/${document_}`],
      ['GET', `/api/documents/${document_}/versions`],
      ['GET', `/api/documents/${document_}/reviews`],
      ['GET', `/api/networks/clients/${theirs}`],
      ['GET', `/api/contacts/clients/${theirs}`],
      ['GET', `/api/sites/${site}`],
      ['GET', `/api/assets/${asset}`],
      ['GET', `/api/security/clients/${theirs}`],
      ['GET', `/api/security/clients/${theirs}/agents`],
      ['GET', `/api/security/clients/${theirs}/domains`],
      ['GET', `/api/plans/clients/${theirs}/plan`],
      ['GET', `/api/processes/clients/${theirs}`],
      ['GET', `/api/assessments/clients/${theirs}/standards`],
      ['GET', `/api/assessments/clients/${theirs}/alignment`],
      ['GET', `/api/accountability/client/${theirs}`],
      ['GET', `/api/links/client/${theirs}`],
      ['GET', `/api/links/document/${document_}`],
      ['POST', `/api/documents/clients/${theirs}`],
      ['POST', `/api/networks/clients/${theirs}`],
      ['POST', `/api/contacts/clients/${theirs}`],
      ['PATCH', `/api/networks/${network}`],
      ['PATCH', `/api/contacts/${contact}`],
      ['DELETE', `/api/contacts/${contact}?version=1`],
      ['PATCH', `/api/documents/${document_}`],
      // The version goes in the body here, not the query. Sent so the
      // request reaches the gate: a request that is refused for being
      // malformed proves nothing about who may see what.
      ['DELETE', `/api/documents/${document_}`, { version: 1 }],
      // Attachments. The download is the one with no client in its
      // path at all, which is the whole reason it is in this sweep.
      ['GET', `/api/documents/attachments/${attachment}`],
      ['POST', `/api/documents/${document_}/attachments`],
      ['DELETE', `/api/documents/${document_}/attachments/${attachment}`],
    ];

    const wrong = [];
    for (const [method, path, sent] of routes) {
      const body = sent ?? (method === 'GET' || method === 'DELETE'
        ? null
        : { version: 1, name: 'x', title: 'x' });
      const { status } = await ask(path, { method, body });
      if (status !== 404) wrong.push(`${method} ${path} answered ${status}`);
    }
    assert.deepEqual(wrong, []);
  });

  it('answers normally on the client they may see', async () => {
    // The other half of the sweep. A gate that refuses everything is
    // not a gate, it is an outage, and a test that only checks the
    // refusals cannot tell the two apart.
    const { status, payload } = await ask(`/api/clients/${mine}`);
    assert.equal(status, 200);
    assert.equal(payload.client.name, 'Allowed Holdings');

    const documents = await ask(`/api/documents/clients/${mine}`);
    assert.equal(documents.status, 200);
  });

  it('keeps the forbidden client out of search, rows and counts alike', async () => {
    const { status, payload } = await ask('/api/search?q=Forbidden');
    assert.equal(status, 200);
    assert.equal(payload.counts.total, 0);
    assert.deepEqual(payload.results.clients, []);
  });

  it('keeps the forbidden client\'s documents out of search', async () => {
    const { payload } = await ask('/api/search?q=How to get in');
    assert.deepEqual(payload.results.documents.map((d) => d.title), []);
    assert.equal(payload.counts.documents, 0);
  });

  it('still finds the allowed client in search', async () => {
    const { payload } = await ask('/api/search?q=Allowed');
    assert.deepEqual(payload.results.clients.map((c) => c.name), ['Allowed Holdings']);
  });

  it('records the refusal, because the 404 is the only other trace', async () => {
    await ask(`/api/clients/${theirs}`);
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'client.access.denied'`,
      [tenantId, restrictedUser],
    );
    assert.ok(rows[0].n > 0, 'a refused read should be in the audit log');
  });

  it('takes effect on the next request, not at session expiry', async () => {
    // The same cookie, before and after. An access change that waits
    // for somebody to sign out again is an access change that has not
    // happened.
    const before = await ask(`/api/clients/${theirs}`);
    assert.equal(before.status, 404);

    await db.query('UPDATE users SET client_access = $2 WHERE id = $1',
      [restrictedUser, 'all']);
    const after_ = await ask(`/api/clients/${theirs}`);
    assert.equal(after_.status, 200);

    await db.query('UPDATE users SET client_access = $2 WHERE id = $1',
      [restrictedUser, 'only']);
    const again = await ask(`/api/clients/${theirs}`);
    assert.equal(again.status, 404);
  });

  it('on except, sees everything but the named one', async () => {
    await db.query('UPDATE users SET client_access = $2 WHERE id = $1',
      [restrictedUser, 'except']);
    await db.query('DELETE FROM user_client_access WHERE user_id = $1', [restrictedUser]);
    await db.query(
      'INSERT INTO user_client_access (tenant_id, user_id, client_id) VALUES ($1, $2, $3)',
      [tenantId, restrictedUser, theirs],
    );

    const list = await ask('/api/clients');
    assert.deepEqual(list.payload.clients.map((c) => c.name), ['Allowed Holdings']);
    assert.equal((await ask(`/api/clients/${theirs}`)).status, 404);
    assert.equal((await ask(`/api/clients/${mine}`)).status, 200);
  });

  it('a client added after the setting was made follows the mode', async () => {
    // The whole reason there are two list modes. On 'except' a new
    // client is included, because nobody excluded it. On 'only' it is
    // not, because nobody added it.
    const fresh = (await one(
      `INSERT INTO clients (tenant_id, name, status, source, is_self)
       VALUES ($1, 'Imported This Morning', 'active', 'halo', false) RETURNING id`,
      [tenantId],
    )).id;

    // Still on 'except' from the test above, excluding `theirs`.
    assert.equal((await ask(`/api/clients/${fresh}`)).status, 200);

    await db.query('UPDATE users SET client_access = $2 WHERE id = $1',
      [restrictedUser, 'only']);
    await db.query('DELETE FROM user_client_access WHERE user_id = $1', [restrictedUser]);
    await db.query(
      'INSERT INTO user_client_access (tenant_id, user_id, client_id) VALUES ($1, $2, $3)',
      [tenantId, restrictedUser, mine],
    );
    assert.equal((await ask(`/api/clients/${fresh}`)).status, 404);
  });

  it('an administrator can set it, and it is version checked', async () => {
    const before = await ask('/api/users', { as: adminCookie });
    const target = before.payload.users.find((u) => u.id === restrictedUser);

    const saved = await ask(`/api/users/${restrictedUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: { mode: 'except', clientIds: [theirs], version: target.version },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.user.clientAccess.mode, 'except');
    assert.deepEqual(saved.payload.user.clientAccess.clientIds, [theirs]);
    assert.match(saved.payload.user.clientAccessLabel, /new clients are included/);

    // The same version again is a conflict, not a silent overwrite.
    const stale = await ask(`/api/users/${restrictedUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: { mode: 'all', clientIds: [], version: target.version },
    });
    assert.equal(stale.status, 409);
  });

  it('lets a narrowed administrator put themselves back to every client', async () => {
    // Caught driving it, 03/12/2026. Every id named is checked against
    // what the administrator can see themselves, and the browser was
    // sending the ticks even on 'all'. So an administrator who had
    // excluded a client from their own account could no longer name
    // it, and 'all' came back as "that is not a client": the one
    // setting that needs no list was refused for its list.
    //
    // The fix is to check what will be stored rather than what was
    // sent, which on 'all' is nothing.
    const start = (await ask('/api/users', { as: adminCookie }))
      .payload.users.find((u) => u.id === adminUser);

    const narrow = await ask(`/api/users/${adminUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: { mode: 'except', clientIds: [theirs], version: start.version },
    });
    assert.equal(narrow.status, 200);
    assert.equal((await ask(`/api/clients/${theirs}`, { as: adminCookie })).status, 404);

    const back = await ask(`/api/users/${adminUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: { mode: 'all', clientIds: [theirs], version: narrow.payload.user.version },
    });
    assert.equal(back.status, 200);
    assert.equal(back.payload.user.clientAccess.mode, 'all');
    assert.deepEqual(back.payload.user.clientAccess.clientIds, []);
    assert.equal((await ask(`/api/clients/${theirs}`, { as: adminCookie })).status, 200);
  });

  it('refuses a mode nobody recognises and an id that is not a client', async () => {
    const current = (await ask('/api/users', { as: adminCookie }))
      .payload.users.find((u) => u.id === restrictedUser);

    const bad = await ask(`/api/users/${restrictedUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: { mode: 'everything', clientIds: [], version: current.version },
    });
    assert.equal(bad.status, 400);

    const notAClient = await ask(`/api/users/${restrictedUser}/client-access`, {
      method: 'PUT', as: adminCookie,
      body: {
        mode: 'only',
        clientIds: ['44444444-4444-4444-4444-444444444444'],
        version: current.version,
      },
    });
    assert.equal(notAClient.status, 400);
  });

  it('a member cannot set anybody\'s access, including their own', async () => {
    const { status } = await ask(`/api/users/${restrictedUser}/client-access`, {
      method: 'PUT',
      body: { mode: 'all', clientIds: [], version: 1 },
    });
    // The same answer a route that is not there gives, so the shape of
    // the administrator surface is not readable from outside it.
    assert.equal(status, 404);
  });
});
