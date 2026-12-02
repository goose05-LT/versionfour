// A row that is gone is not a row somebody else edited.
//
// `UPDATE ... WHERE id = $1 AND version = $2` returning nothing has two
// causes, and they want opposite things from the person at the screen:
//
//   the version moved on -> somebody else saved first. Reload and redo.
//   the row is gone      -> stop. There is nothing to reload.
//
// Most of the stores answered "changed since you loaded it" for both,
// which sends a technician to reload a screen for a thing that is not
// there any more, and then to do it again when the reload is empty.
// noRowError() in db.js reads the row on the path that has already
// failed and says which it was.
//
// Two halves here, as with the clearing tests. The deleted half is the
// fix. The stale half is the one that would make this a regression if
// the read were wired up backwards, so it is never left out.
//
// Gated on DATABASE_URL: what is being tested is the SQL.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('a deleted row is not a conflict', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let accountability;
  let clients;
  let networks;
  let onboarding;
  let plans;
  let standards;
  let tenantId;
  let clientId;
  let domainId;

  const key = () => `k${randomUUID().slice(0, 8)}`;

  const insert = async (table, cols) => {
    const names = Object.keys(cols);
    const values = Object.values(cols);
    const holes = names.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await db.query(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${holes}) RETURNING *`,
      values,
    );
    return rows[0];
  };

  // What the person did between loading the screen and saving.
  const remove = (table, id) => db.query(
    `UPDATE ${table} SET deleted_at = now() WHERE id = $1`,
    [id],
  );

  before(async () => {
    db = await import('../src/db.js');
    accountability = await import('../src/stores/accountabilityStore.js');
    clients = await import('../src/stores/clientStore.js');
    networks = await import('../src/stores/networkStore.js');
    onboarding = await import('../src/stores/onboardingStore.js');
    plans = await import('../src/stores/planStore.js');
    standards = await import('../src/stores/standardStore.js');

    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`gonetest-${Date.now()}`, 'Deleted Row Test'],
    )).rows[0].id;

    clientId = (await insert('clients', {
      tenant_id: tenantId, name: 'Deleted Row Test Client', status: 'active', source: 'hand',
    })).id;

    domainId = (await insert('technology_domains', {
      tenant_id: tenantId, key: key(), name: 'Test Domain',
    })).id;
  });

  after(async () => {
    if (!tenantId) return;
    for (const table of [
      'assessment_items', 'assessments', 'initiatives',
      'client_onboarding_steps', 'client_onboardings',
      'onboarding_template_steps', 'onboarding_templates',
      'plan_features', 'plan_feature_groups', 'plans', 'plan_groups',
      'standards', 'technology_domains', 'networks', 'systems', 'teams',
      'roles', 'users', 'clients',
    ]) {
      await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    }
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.closePool();
  });

  // --- every table name is a real table ------------------------------------
  //
  // The table goes into noRowError as a string, because a parameter
  // cannot carry one. A typo in it would only ever show on the path
  // that has already failed, which is the path nobody drives by hand.
  // So each name is run once against the real database.

  const TABLES = [
    'teams', 'systems', 'clients', 'client_contacts', 'documents', 'networks',
    'onboarding_template_steps', 'client_onboarding_steps', 'client_onboardings',
    'plan_groups', 'plans', 'plan_feature_groups', 'plan_features',
    'technology_domains', 'standards', 'assessment_items', 'assessments',
    'initiatives',
  ];

  for (const table of TABLES) {
    it(`looks ${table} up without complaint`, async () => {
      const err = await db.noRowError(table, tenantId, randomUUID(), {
        thing: 'thing', conflict: 'changed',
      });
      assert.equal(err.name, 'NotFoundError');
      assert.equal(err.status, 404);
    });
  }

  it('refuses anything that is not a table name', async () => {
    await assert.rejects(
      () => db.noRowError('teams; DROP TABLE teams', tenantId, randomUUID(), {
        thing: 'thing', conflict: 'changed',
      }),
      /not a table name/,
    );
  });

  // --- the stores -----------------------------------------------------------
  //
  // One per shape rather than one per function: what differs between the
  // call sites is the table name and the name of the id variable, and
  // both of those are wrong or right per site. The two sites whose id is
  // not called `id` are here on purpose.

  const bothWays = (what, make, call) => {
    it(`says ${what} is gone when it has been deleted`, async () => {
      const { id, version, table } = await make();
      await remove(table, id);
      await assert.rejects(() => call(id, version), (err) => {
        assert.equal(err.name, 'NotFoundError');
        assert.equal(err.status, 404);
        return true;
      });
    });

    it(`says ${what} changed when somebody else saved first`, async () => {
      const { id, version } = await make();
      await assert.rejects(() => call(id, version - 1), (err) => {
        assert.equal(err.name, 'ConflictError');
        assert.equal(err.status, 409);
        return true;
      });
    });
  };

  bothWays(
    'a system',
    async () => ({
      table: 'systems',
      ...(await accountability.createSystem(tenantId, {
        key: key(), name: 'Test System', vendor: 'V', purpose: 'p',
      })),
    }),
    (id, version) => accountability.updateSystem(tenantId, id, { name: 'New' }, version),
  );

  bothWays(
    'a client',
    async () => ({
      table: 'clients',
      ...(await insert('clients', {
        tenant_id: tenantId, name: 'Another', status: 'active', source: 'hand',
      })),
    }),
    (id, version) => clients.setOwnership(tenantId, id, { tamUserId: null }, version),
  );

  bothWays(
    'a network',
    async () => ({
      table: 'networks',
      ...(await insert('networks', {
        tenant_id: tenantId, client_id: clientId, name: 'A network',
      })),
    }),
    (id, version) => networks.softDelete(tenantId, id, version),
  );

  bothWays(
    'a plan',
    async () => ({
      table: 'plans',
      ...(await insert('plans', { tenant_id: tenantId, key: key(), name: 'A plan' })),
    }),
    (id, version) => plans.updatePlan(tenantId, id, { name: 'Renamed' }, version),
  );

  // settleStep takes its id as `stepId`, not `id`.
  bothWays(
    'a run step',
    async () => {
      const run = await insert('client_onboardings', {
        tenant_id: tenantId, client_id: clientId, name: 'A run',
      });
      return {
        table: 'client_onboarding_steps',
        ...(await insert('client_onboarding_steps', {
          tenant_id: tenantId, onboarding_id: run.id, position: 10, title: 'A step',
        })),
      };
    },
    (id, version) => onboarding.settleStep(tenantId, id, { state: 'done' }, version),
  );

  // rateItem takes its id as `itemId`.
  bothWays(
    'a rating',
    async () => {
      const assessment = await insert('assessments', {
        tenant_id: tenantId, client_id: clientId, title: 'An assessment',
      });
      const standard = await insert('standards', {
        tenant_id: tenantId, domain_id: domainId, key: key(), title: 'A standard',
      });
      return {
        table: 'assessment_items',
        ...(await insert('assessment_items', {
          tenant_id: tenantId,
          assessment_id: assessment.id,
          standard_id: standard.id,
          domain_id: domainId,
          title_at_time: 'A standard',
          weight_at_time: 1,
        })),
      };
    },
    (id, version) => standards.rateItem(tenantId, id, { rating: 'satisfactory' }, version),
  );
});
