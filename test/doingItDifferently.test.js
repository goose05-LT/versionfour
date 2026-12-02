// A client that does a universal thing differently.
//
// Glyn, 02/12/2026: "There should only be a link to universal document
// or a universal document. Any exceptions should be flagged
// differently."
//
// The rule has four halves and only two of them are in the database.
// The foreign key says the target row exists. The check constraint says
// the document making the exception belongs to a client. What the
// database cannot say, and what these tests are about, is that the
// target is a universal document and that it is ours: both of those are
// checked where the document is written, and a rule enforced in one
// place and assumed in the other is a rule that stops being true.
//
// The fourth is the one that is easy to lose in a refactor: clearing
// the exception. "This client follows the universal document after all"
// is an instruction, not an omission, and a COALESCE cannot tell the
// two apart.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('doing it differently', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let documents;
  let mine;
  let theirs;
  let clientA;
  let clientB;
  let universal;
  let theirUniversal;

  const makeTenant = async (slug) => (await db.query(
    `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
    [slug, slug],
  )).rows[0].id;

  const makeClient = async (tenantId, name) => (await db.query(
    `INSERT INTO clients (tenant_id, name, status, source)
     VALUES ($1, $2, 'active', 'hand') RETURNING id`,
    [tenantId, name],
  )).rows[0].id;

  const makeDocument = async (tenantId, clientId, title, scope) => (await db.query(
    `INSERT INTO documents (tenant_id, client_id, title, kind, scope, status)
     VALUES ($1, $2, $3, 'how-to', $4, 'draft') RETURNING id`,
    [tenantId, clientId, title, scope],
  )).rows[0].id;

  before(async () => {
    db = await import('../src/db.js');
    documents = await import('../src/stores/documentStore.js');
    const stamp = Date.now();
    mine = await makeTenant(`excmine-${stamp}`);
    theirs = await makeTenant(`exctheirs-${stamp}`);
    clientA = await makeClient(mine, 'Aardvark Dental');
    clientB = await makeClient(mine, 'Bellbird Freight');
    universal = await makeDocument(mine, clientA, 'How to monitor backups', 'universal');
    theirUniversal = await makeDocument(
      theirs, await makeClient(theirs, 'Someone else'), 'Their guide', 'universal',
    );
  });

  after(async () => {
    for (const tenantId of [mine, theirs]) {
      if (!tenantId) continue;
      await db.query('DELETE FROM document_versions WHERE tenant_id = $1', [tenantId]);
      await db.query('UPDATE documents SET instead_of_id = NULL WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM documents WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM clients WHERE tenant_id = $1', [tenantId]);
      await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    }
    await db.closePool();
  });

  it('knows a universal document of ours by name', async () => {
    assert.deepEqual(await documents.isUniversal(mine, universal),
      { title: 'How to monitor backups' });
  });

  it('does not call a client document universal', async () => {
    const theirs_ = await makeDocument(mine, clientA, 'Something local', 'client');
    assert.equal(await documents.isUniversal(mine, theirs_), null);
  });

  it('does not call another tenant\'s universal document ours', async () => {
    assert.equal(await documents.isUniversal(mine, theirUniversal), null);
  });

  it('says the same about a uuid that is nothing at all', async () => {
    // Told apart, the two answers would sort guessed uuids into real
    // and not real.
    assert.equal(await documents.isUniversal(mine, theirUniversal),
      await documents.isUniversal(mine, randomUUID()));
  });

  it('carries the title it stands in for on the row', async () => {
    const own = await documents.create(mine, {
      clientId: clientA, title: 'How to monitor backups here', scope: 'client',
      insteadOfId: universal,
    });
    const read = await documents.findById(mine, own.id);
    assert.equal(read.insteadOfId, universal);
    assert.equal(read.insteadOfTitle, 'How to monitor backups');
  });

  it('lists who does it differently, by client name', async () => {
    await documents.create(mine, {
      clientId: clientB, title: 'Backups, the Bellbird way', scope: 'client',
      insteadOfId: universal,
    });
    const standing = await documents.exceptionsTo(mine, universal);
    assert.deepEqual(standing.map((e) => e.clientName),
      ['Aardvark Dental', 'Bellbird Freight']);
  });

  it('counts them for the list that shows every universal document', async () => {
    const counts = await documents.exceptionCounts(mine);
    assert.equal(counts.get(universal), 2);
  });

  it('maps one client\'s answers by the document they replace', async () => {
    const forA = await documents.exceptionsForClient(mine, clientA);
    assert.equal(forA.get(universal).title, 'How to monitor backups here');
    const forB = await documents.exceptionsForClient(mine, clientB);
    assert.equal(forB.get(universal).title, 'Backups, the Bellbird way');
  });

  it('refuses a second answer from the same client to the same document', async () => {
    // Two documents at one client both claiming to be the local answer
    // is a question with two answers, which is worse than one with none.
    await assert.rejects(() => documents.create(mine, {
      clientId: clientA, title: 'Backups again', scope: 'client',
      insteadOfId: universal,
    }), (err) => /documents_one_exception_per_universal/.test(err.message));
  });

  it('refuses an exception on a document that applies everywhere', async () => {
    await assert.rejects(() => documents.create(mine, {
      clientId: clientA, title: 'A second universal', scope: 'universal',
      insteadOfId: universal,
    }), (err) => /documents_exception_belongs_to_a_client/.test(err.message));
  });

  it('clears it back to nothing, which is not the same as not saying', async () => {
    const own = await documents.create(mine, {
      clientId: clientB, title: 'A different subject', scope: 'client',
    });
    const other = await makeDocument(mine, clientA, 'How to rotate keys', 'universal');

    const pointed = await documents.update(mine, own.id, { insteadOfId: other }, own.version);
    assert.equal(pointed.insteadOfId, other);

    // A save that says nothing about it leaves it alone.
    const renamed = await documents.update(mine, own.id, { title: 'Renamed' }, pointed.version);
    assert.equal(renamed.insteadOfId, other);

    // And null is a real instruction, not a missing field.
    const cleared = await documents.update(mine, own.id, { insteadOfId: null }, renamed.version);
    assert.equal(cleared.insteadOfId, null);
  });
});
