// A link can only point at something this tenant owns.
//
// The target of a link arrives as a uuid in a request body, which is
// whatever the sender typed. The foreign key asks only whether that row
// exists somewhere. Scoping the reads was half of it: a link written to
// another tenant's document would still have been stored, and the row
// it pointed at would still have been read by anybody who later removed
// the scope on the join.
//
// Single tenant today. The whole point of putting tenant_id in from the
// first migration is not having to remember this on the afternoon that
// stops being true.
//
// Refused as not found rather than as forbidden, on purpose: told apart,
// the refusal answers whether a guessed uuid is real.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('a link points at our own things', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let links;
  let mine;
  let theirs;
  let myDocument;
  let theirDocument;
  let subjectId;

  const makeTenant = async (slug) => (await db.query(
    `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
    [slug, slug],
  )).rows[0].id;

  const makeDocument = async (tenantId) => {
    const clientId = (await db.query(
      `INSERT INTO clients (tenant_id, name, status, source)
       VALUES ($1, 'A client', 'active', 'hand') RETURNING id`,
      [tenantId],
    )).rows[0].id;
    return (await db.query(
      `INSERT INTO documents (tenant_id, client_id, title, kind, scope, status)
       VALUES ($1, $2, 'A document', 'runbook', 'client', 'draft') RETURNING id`,
      [tenantId, clientId],
    )).rows[0].id;
  };

  before(async () => {
    db = await import('../src/db.js');
    links = await import('../src/stores/linkStore.js');
    const stamp = Date.now();
    mine = await makeTenant(`linkmine-${stamp}`);
    theirs = await makeTenant(`linktheirs-${stamp}`);
    myDocument = await makeDocument(mine);
    theirDocument = await makeDocument(theirs);
    subjectId = randomUUID();
  });

  after(async () => {
    for (const tenantId of [mine, theirs]) {
      if (!tenantId) continue;
      for (const table of ['subject_links', 'documents', 'clients']) {
        await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
      await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    }
    await db.closePool();
  });

  const aLink = (documentId) => ({
    subjectType: 'standard',
    subjectId,
    kind: 'document',
    label: 'How it is done',
    documentId,
    url: null,
    processTemplateId: null,
    standardId: null,
    systemId: null,
  });

  it('writes a link to a document of ours', async () => {
    const made = await links.add(mine, aLink(myDocument));
    assert.equal(made.documentId, myDocument);
  });

  it('refuses a link to another tenant\'s document', async () => {
    await assert.rejects(() => links.add(mine, aLink(theirDocument)), (err) => {
      assert.equal(err.name, 'NotFoundError');
      assert.equal(err.status, 404);
      return true;
    });
  });

  it('refuses a link to a document that is not there at all', async () => {
    await assert.rejects(() => links.add(mine, aLink(randomUUID())), (err) => {
      assert.equal(err.name, 'NotFoundError');
      return true;
    });
  });

  it('says nothing different about the two', async () => {
    // If the wording differed, a sender could sort the uuids they
    // guessed into real and not real.
    const message = async (documentId) => {
      try {
        await links.add(mine, aLink(documentId));
        return 'no error';
      } catch (err) {
        return `${err.name}: ${err.message}`;
      }
    };
    assert.equal(await message(theirDocument), await message(randomUUID()));
  });

  it('leaves nothing behind when it refuses', async () => {
    const { rows } = await db.query(
      `SELECT count(*)::integer AS n FROM subject_links WHERE document_id = $1`,
      [theirDocument],
    );
    assert.equal(rows[0].n, 0);
  });
});
