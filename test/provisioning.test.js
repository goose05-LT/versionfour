// Furnishing a tenant from the catalogue, against a real database.
//
// Gated on DATABASE_URL like the other database tests. The pure half
// of this lives in catalogue.test.js; what is checked here is the
// half that only goes wrong against real tables: where a catalogue
// document lands, that a second run does not give a tenant a second
// copy, and that knowledge waiting on a connector really does wait.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('provisioning a tenant', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let clientStore;
  let documentStore;
  let provisionService;
  let tenantId;
  let self;
  let documents;

  before(async () => {
    db = await import('../src/db.js');
    clientStore = await import('../src/stores/clientStore.js');
    documentStore = await import('../src/stores/documentStore.js');
    provisionService = await import('../src/provisioning/provisionService.js');

    const tenant = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`provtest-${Date.now()}`, 'Provisioning Test'],
    )).rows[0];
    tenantId = tenant.id;

    await provisionService.provision(tenantId);

    self = await clientStore.findSelf(tenantId);
    // Universal: the catalogue is how we do things everywhere, so
    // these are read the way Knowledge reads them rather than as any
    // one client's documentation.
    documents = await documentStore.listUniversal(tenantId);
  });

  after(async () => {
    if (!tenantId) return;
    // Children first: documents reference the client, the client
    // references the tenant.
    await db.query('DELETE FROM document_versions WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM documents WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM catalogue_applied WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM process_template_steps WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM process_templates WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM standards WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM technology_domains WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM systems WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM plan_groups WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM clients WHERE tenant_id = $1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.closePool();
  });

  it('gives the tenant somewhere to document itself', () => {
    assert.ok(self, 'there is a self row');
    assert.equal(self.name, 'Provisioning Test', 'named after the tenant');
  });

  it('files the catalogue documents on it', () => {
    const keys = documents.map((d) => d.title);
    assert.ok(documents.length > 0, 'at least one document arrived');
    assert.ok(
      keys.some((t) => /matched to an organisation/i.test(t)),
      `the matching document is there, got ${JSON.stringify(keys)}`,
    );
    for (const doc of documents) {
      // The system of record is named on screen, and nobody here
      // wrote these.
      assert.equal(doc.source, 'catalogue');
      assert.equal(doc.clientId, self.id);
      assert.equal(doc.scope, 'universal');
    }
  });

  it('gives every section the key the editor needs', () => {
    // Without it the Edit and Remove buttons on a catalogue section
    // quietly do nothing, which is the kind of broken nobody reports.
    for (const doc of documents) {
      const sections = doc.body?.sections ?? [];
      assert.ok(sections.length > 0, `${doc.title} has sections`);
      for (const section of sections) {
        assert.ok(section.key, `${doc.title} / ${section.title} has a key`);
        assert.ok(section.title, 'a section has a heading');
      }
    }
  });

  it('holds back the knowledge that waits on a connector', () => {
    // This tenant has no connectors, so the Huntress and EasyDMARC
    // documents must not be here. "Not here yet" and "does not exist"
    // are different facts and this is the one that proves it.
    const titles = documents.map((d) => d.title).join(' | ');
    assert.ok(!/Huntress/i.test(titles), `Huntress knowledge arrived early: ${titles}`);
    assert.ok(!/EasyDMARC/i.test(titles), `EasyDMARC knowledge arrived early: ${titles}`);
  });

  it('brings it in when the connector is', async () => {
    const { applied } = await provisionService.provisionForSource(tenantId, 'huntress');
    assert.ok(applied > 0, 'something arrived with Huntress');

    const after = await documentStore.listUniversal(tenantId);
    assert.ok(after.some((d) => /Huntress/i.test(d.title)), 'the Huntress document is here now');

    // And not twice.
    const again = await provisionService.provisionForSource(tenantId, 'huntress');
    assert.equal(again.applied, 0, 'a second run brings nothing');
  });

  it('does not give a tenant a second copy of anything', async () => {
    const before = (await db.query(
      'SELECT count(*)::int AS n FROM documents WHERE tenant_id = $1 AND deleted_at IS NULL',
      [tenantId],
    )).rows[0].n;

    const detail = await provisionService.provision(tenantId);
    assert.equal(detail.applied, 0, 'nothing new to apply');

    const after = (await db.query(
      'SELECT count(*)::int AS n FROM documents WHERE tenant_id = $1 AND deleted_at IS NULL',
      [tenantId],
    )).rows[0].n;
    assert.equal(after, before);
  });
});
