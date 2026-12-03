// Searching across everything.
//
// Glyn, 03/12/2026: give the header's Search everything the same
// treatment as the document lists.
//
// Three things these tests hold down, all of them the kind that fail
// quietly:
//
// The count and the rows are the same question asked twice, so they
// can drift. A screen that says "25 of 37" while the 37 was counted
// with different rules is worse than one that never claimed a total.
//
// The words inside a document are searched by reading the sections
// out, not by matching the stored JSON as text. `body::text ILIKE`
// matched "sections", "title", "text" and "key" in every document
// ever written, so those four words returned the lot and the screen
// then could not say where any of them matched.
//
// A universal document does not belong to the client whose row owns
// it, and a search result that says it does sends somebody looking
// for it somewhere it has never been.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('searching across everything', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let search;
  let mine;
  let theirs;
  let clientA;

  const makeTenant = async (slug) => (await db.query(
    'INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id',
    [slug, slug],
  )).rows[0].id;

  const makeClient = async (tenantId, name, isSelf = false) => (await db.query(
    `INSERT INTO clients (tenant_id, name, status, source, is_self)
     VALUES ($1, $2, 'active', 'hand', $3) RETURNING id`,
    [tenantId, name, isSelf],
  )).rows[0].id;

  const makeDocument = async (tenantId, clientId, title, scope, body, tags = []) => (await db.query(
    `INSERT INTO documents (tenant_id, client_id, title, kind, scope, status, body, tags)
     VALUES ($1, $2, $3, 'how-to', $4, 'current', $5, $6) RETURNING id`,
    [tenantId, clientId, title, scope, JSON.stringify(body), tags],
  )).rows[0].id;

  before(async () => {
    db = await import('../src/db.js');
    search = await import('../src/stores/searchStore.js');
    const stamp = Date.now();
    mine = await makeTenant(`srchmine-${stamp}`);
    theirs = await makeTenant(`srchtheirs-${stamp}`);
    clientA = await makeClient(mine, 'Zenith Marmalade Pty Ltd');
    const self = await makeClient(mine, 'Our own company', true);

    // Thirty, so a default page of twenty-five leaves five behind and
    // the screen has something to be honest about.
    for (let i = 1; i <= 30; i += 1) {
      await makeDocument(mine, clientA, `How to rotate a quokka valve ${i}`, 'client', {
        sections: [{ key: 'steps', title: 'Steps', text: 'Shut the inlet before the outlet.' }],
      });
    }

    await makeDocument(mine, clientA, 'How to open the vault', 'client', {
      sections: [{ key: 'steps', title: 'Steps', text: 'The keys live in the marzipan cupboard.' }],
      prerequisites: [{ key: 'p1', text: 'A torch and a stepladder' }],
    }, ['nougat']);

    await makeDocument(mine, self, 'How we do it everywhere', 'universal', {
      sections: [{ key: 'steps', title: 'Steps', text: 'The same at every site.' }],
    });

    await makeDocument(theirs, await makeClient(theirs, 'Another tenant'), 'How to open the vault', 'client', {
      sections: [{ key: 'steps', title: 'Steps', text: 'The keys live in the marzipan cupboard.' }],
    });
  });

  after(async () => {
    for (const tenantId of [mine, theirs]) {
      if (!tenantId) continue;
      await db.query('DELETE FROM document_versions WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM documents WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM clients WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    }
    await db.closePool();
  });

  it('counts what there is and returns what was asked for', async () => {
    const found = await search.search(mine, 'quokka valve', { perType: 25 });
    assert.equal(found.documents.total, 30);
    assert.equal(found.documents.rows.length, 25);
  });

  it('the count and the rows agree when nothing is left behind', async () => {
    const found = await search.search(mine, 'quokka valve', { perType: 100 });
    assert.equal(found.documents.total, 30);
    assert.equal(found.documents.rows.length, 30);
  });

  it('will not hand over the whole table however it is asked', async () => {
    const found = await search.search(mine, 'quokka valve', { perType: 100000 });
    assert.ok(found.documents.rows.length <= search.MAX_PER_TYPE);
  });

  it('finds the words inside a document', async () => {
    const found = await search.search(mine, 'marzipan');
    assert.deepEqual(found.documents.rows.map((d) => d.title), ['How to open the vault']);
  });

  it('finds a prerequisite, because that is where the licence note lives', async () => {
    const found = await search.search(mine, 'stepladder');
    assert.deepEqual(found.documents.rows.map((d) => d.title), ['How to open the vault']);
  });

  it('finds a tag', async () => {
    const found = await search.search(mine, 'nougat');
    assert.deepEqual(found.documents.rows.map((d) => d.title), ['How to open the vault']);
  });

  it('does not match the shape a document is stored in', async () => {
    // "sections", "title", "text" and "key" are in the JSON of every
    // document. Matching the stored text returned all of them, for a
    // word nobody had written.
    for (const shape of ['sections', 'prerequisites']) {
      const found = await search.search(mine, shape);
      assert.equal(found.documents.total, 0, `"${shape}" should match nothing`);
    }
  });

  it('carries the body, so the screen can say which section matched', async () => {
    const found = await search.search(mine, 'marzipan');
    const hit = found.documents.rows[0];
    assert.equal(hit.body.sections[0].title, 'Steps');
    assert.ok(hit.body.sections[0].text.includes('marzipan'));
  });

  it('says a universal document is universal rather than that client\'s', async () => {
    const found = await search.search(mine, 'everywhere');
    const hit = found.documents.rows[0];
    assert.equal(hit.scope, 'universal');
    assert.equal(hit.clientIsSelf, true);
  });

  it('never reaches into another tenant', async () => {
    const found = await search.search(mine, 'marzipan');
    assert.equal(found.documents.total, 1);
    const ours = await search.search(theirs, 'marzipan');
    assert.equal(ours.documents.total, 1);
    assert.notDeepEqual(found.documents.rows[0].id, ours.documents.rows[0].id);
  });

  it('does not offer our own company as a client to open', async () => {
    const found = await search.search(mine, 'Our own company');
    assert.equal(found.clients.total, 0);
  });

  it('takes a wildcard as a character somebody typed', async () => {
    const found = await search.search(mine, '%');
    assert.equal(found.documents.total, 0);
  });

  it('returns every type, even when a type has nothing', async () => {
    const found = await search.search(mine, 'marzipan');
    assert.deepEqual(Object.keys(found).sort(), [...search.TYPES].sort());
    for (const type of search.TYPES) {
      assert.equal(typeof found[type].total, 'number');
      assert.ok(Array.isArray(found[type].rows));
    }
  });
});
