// Clearing a field, and leaving it alone, are different instructions.
//
// This is a database test, gated on DATABASE_URL like the others,
// because the thing being tested is the SQL. COALESCE($n, column) reads
// a null as "say nothing about this column", so a store written with it
// cannot be told to empty a field: the edit form sends `url: null` for
// a box somebody has cleared, and the old address comes back.
//
// That failed silently, which is why it needs a test rather than care.
// Nothing on the screen said no. The value simply reappeared, and the
// person who cleared it had no reason to look again.
//
// Found on systems, then in nine more places. Each one gets both halves
// here: clearing empties it, and saying nothing leaves it alone. The
// second half is the one that would turn this fix into data loss if the
// flag were wired up wrongly, so it is never left out.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const live = Boolean(process.env.DATABASE_URL);

describe('clearing a field', { skip: live ? false : 'no DATABASE_URL' }, () => {
  let db;
  let accountability;
  let plans;
  let standards;
  let onboarding;
  let tenantId;
  let clientId;
  let domainId;

  const key = () => `k${randomUUID().slice(0, 8)}`;

  // Only the columns the table insists on, so a test row stays a test
  // row and not a second copy of the store it is testing.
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

  before(async () => {
    db = await import('../src/db.js');
    accountability = await import('../src/stores/accountabilityStore.js');
    plans = await import('../src/stores/planStore.js');
    standards = await import('../src/stores/standardStore.js');
    onboarding = await import('../src/stores/onboardingStore.js');

    // A tenant of its own, so nothing here can disturb real data and
    // nothing real can make the assertions pass by accident.
    tenantId = (await db.query(
      `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id`,
      [`cleartest-${Date.now()}`, 'Clearing Test'],
    )).rows[0].id;

    clientId = (await insert('clients', {
      tenant_id: tenantId, name: 'Clearing Test Client', status: 'active', source: 'hand',
    })).id;

    domainId = (await insert('technology_domains', {
      tenant_id: tenantId, key: key(), name: 'Test Domain',
    })).id;
  });

  after(async () => {
    if (!tenantId) return;
    // Children first, because these are real foreign keys.
    for (const table of [
      'assessment_items', 'assessments', 'initiatives',
      'client_onboarding_steps', 'client_onboardings',
      'onboarding_template_steps', 'onboarding_templates',
      'plan_features', 'plan_feature_groups', 'plans', 'plan_groups',
      'standards', 'technology_domains', 'systems', 'teams', 'roles', 'users', 'clients',
    ]) {
      await db.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    }
    await db.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await db.closePool();
  });

  // --- the one it was found on ---------------------------------------------

  const aSystem = () => accountability.createSystem(tenantId, {
    key: key(),
    name: 'Test System',
    vendor: 'Test Vendor',
    purpose: 'Being tested',
    url: 'https://before.example',
  });

  it('empties a system address when the address is sent as null', async () => {
    const made = await aSystem();
    const saved = await accountability.updateSystem(tenantId, made.id, { url: null }, made.version);
    assert.equal(saved.url, null);
  });

  it('leaves a system address alone when the caller says nothing about it', async () => {
    const made = await aSystem();
    const saved = await accountability.updateSystem(
      tenantId, made.id, { name: 'Renamed' }, made.version,
    );
    assert.equal(saved.name, 'Renamed');
    assert.equal(saved.url, 'https://before.example');
  });

  it('stores an emptied box as nothing, not as an empty string', async () => {
    // Absent is not empty. Two systems, one with no address and one with
    // an address of '', read the same on every screen and behave
    // differently in every query.
    const made = await aSystem();
    const saved = await accountability.updateSystem(
      tenantId, made.id, { url: '   ' }, made.version,
    );
    assert.equal(saved.url, null);
  });

  it('empties a system vendor and purpose, and keeps what nobody mentioned', async () => {
    const made = await aSystem();
    const saved = await accountability.updateSystem(
      tenantId, made.id, { vendor: null, purpose: '' }, made.version,
    );
    assert.equal(saved.vendor, null);
    assert.equal(saved.purpose, null);
    assert.equal(saved.url, 'https://before.example');
    assert.equal(saved.name, 'Test System');
  });

  it('still refuses an edit made against a version somebody has moved on from', async () => {
    const made = await aSystem();
    await accountability.updateSystem(tenantId, made.id, { url: null }, made.version);
    await assert.rejects(
      () => accountability.updateSystem(
        tenantId, made.id, { url: 'https://after.example' }, made.version,
      ),
      /changed/,
    );
  });

  it('undefined is not an instruction to empty anything', async () => {
    // A payload built with `{ ...body, extra }` can carry a key whose
    // value is undefined. Nobody typed that, so it must read as silence.
    const made = await aSystem();
    const saved = await accountability.updateSystem(
      tenantId, made.id, { url: undefined, vendor: undefined }, made.version,
    );
    assert.equal(saved.url, 'https://before.example');
    assert.equal(saved.vendor, 'Test Vendor');
  });

  // --- teams and roles -----------------------------------------------------

  it('empties a team description, and a rename does not', async () => {
    const team = await accountability.createTeam(tenantId, {
      key: key(), name: 'Test Team', description: 'Before',
    });
    const cleared = await accountability.updateTeam(
      tenantId, team.id, { description: null }, team.version,
    );
    assert.equal(cleared.description, null);

    const other = await accountability.createTeam(tenantId, {
      key: key(), name: 'Other Team', description: 'Kept',
    });
    const renamed = await accountability.updateTeam(
      tenantId, other.id, { name: 'Renamed' }, other.version,
    );
    assert.equal(renamed.description, 'Kept');
  });

  it('empties a role description, and a rename does not', async () => {
    const role = await accountability.createRole(tenantId, {
      key: key(), name: 'Test Role', description: 'Before',
    });
    const cleared = await accountability.updateRole(
      tenantId, role.id, { description: null }, role.version,
    );
    assert.equal(cleared.description, null);

    const other = await accountability.createRole(tenantId, {
      key: key(), name: 'Other Role', description: 'Kept',
    });
    const renamed = await accountability.updateRole(
      tenantId, other.id, { name: 'Renamed' }, other.version,
    );
    assert.equal(renamed.description, 'Kept');
  });

  // --- standards -----------------------------------------------------------

  it('empties a technology domain description, and a rename does not', async () => {
    const made = await insert('technology_domains', {
      tenant_id: tenantId, key: key(), name: 'D', description: 'Before',
    });
    const cleared = await standards.updateDomain(
      tenantId, made.id, { description: null }, made.version,
    );
    assert.equal(cleared.description, null);

    const other = await insert('technology_domains', {
      tenant_id: tenantId, key: key(), name: 'D2', description: 'Kept',
    });
    const renamed = await standards.updateDomain(
      tenantId, other.id, { name: 'Renamed' }, other.version,
    );
    assert.equal(renamed.description, 'Kept');
  });

  const aStandard = () => insert('standards', {
    tenant_id: tenantId,
    domain_id: domainId,
    key: key(),
    title: 'A standard',
    why: 'Because',
    how_to_assess: 'Look at it',
    evidence_system: 'Halo',
    satisfactory_descriptor: 'Good',
    needs_attention_descriptor: 'Middling',
    at_risk_descriptor: 'Bad',
    auto_source: 'ninja',
  });

  it('empties everything on a standard that can be emptied', async () => {
    // A standard whose "why" somebody deleted must not quietly keep the
    // old reason: the reason is the part a client is shown.
    const made = await aStandard();
    const saved = await standards.updateStandard(tenantId, made.id, {
      why: null,
      howToAssess: null,
      evidenceSystem: '',
      satisfactoryDescriptor: null,
      needsAttentionDescriptor: null,
      atRiskDescriptor: null,
      autoSource: null,
    }, made.version);
    assert.equal(saved.why, null);
    assert.equal(saved.howToAssess, null);
    assert.equal(saved.evidenceSystem, null);
    assert.equal(saved.satisfactoryDescriptor, null);
    assert.equal(saved.needsAttentionDescriptor, null);
    assert.equal(saved.atRiskDescriptor, null);
    assert.equal(saved.autoSource, null);
    assert.equal(saved.title, 'A standard', 'the title is not one of them');
  });

  it('keeps all of them when the caller only renames the standard', async () => {
    const made = await aStandard();
    const saved = await standards.updateStandard(
      tenantId, made.id, { title: 'Renamed' }, made.version,
    );
    assert.equal(saved.title, 'Renamed');
    assert.equal(saved.why, 'Because');
    assert.equal(saved.howToAssess, 'Look at it');
    assert.equal(saved.evidenceSystem, 'Halo');
    assert.equal(saved.satisfactoryDescriptor, 'Good');
    assert.equal(saved.needsAttentionDescriptor, 'Middling');
    assert.equal(saved.atRiskDescriptor, 'Bad');
    assert.equal(saved.autoSource, 'ninja');
  });

  it('empties the note on a rating, and keeps it when only the rating changes', async () => {
    const assessment = await insert('assessments', {
      tenant_id: tenantId, client_id: clientId, title: 'An assessment',
    });
    // One item per standard in an assessment, so each needs its own.
    const anItem = async () => insert('assessment_items', {
      tenant_id: tenantId,
      assessment_id: assessment.id,
      standard_id: (await aStandard()).id,
      domain_id: domainId,
      title_at_time: 'A standard',
      weight_at_time: 1,
      comment: 'Before',
    });

    const one = await anItem();
    const cleared = await standards.rateItem(
      tenantId, one.id, { rating: 'satisfactory', comment: null }, one.version,
    );
    assert.equal(cleared.comment, null);

    const two = await anItem();
    const kept = await standards.rateItem(
      tenantId, two.id, { rating: 'at_risk' }, two.version,
    );
    assert.equal(kept.comment, 'Before');
  });

  it('empties the parts of an initiative that are optional', async () => {
    const anInitiative = () => insert('initiatives', {
      tenant_id: tenantId,
      client_id: clientId,
      title: 'Do the thing',
      summary: 'Before',
      recommendation: 'Do it',
      estimated_hours: 4,
      quote_ref: 'Q-1',
    });

    const one = await anInitiative();
    const cleared = await standards.updateInitiative(tenantId, one.id, {
      summary: null, recommendation: null, estimatedHours: null, quoteRef: '',
    }, one.version);
    assert.equal(cleared.summary, null);
    assert.equal(cleared.recommendation, null);
    assert.equal(cleared.estimatedHours, null);
    assert.equal(cleared.quoteRef, null);
    assert.equal(cleared.title, 'Do the thing');

    const two = await anInitiative();
    const kept = await standards.updateInitiative(
      tenantId, two.id, { status: 'approved' }, two.version,
    );
    assert.equal(kept.summary, 'Before');
    assert.equal(kept.recommendation, 'Do it');
    assert.equal(Number(kept.estimatedHours), 4);
    assert.equal(kept.quoteRef, 'Q-1');
  });

  // --- plans ---------------------------------------------------------------

  it('empties a plan summary and audience, and keeps them on a rename', async () => {
    const aPlan = () => insert('plans', {
      tenant_id: tenantId, key: key(), name: 'A plan',
      summary: 'Before', audience: 'Everyone',
    });

    const one = await aPlan();
    const cleared = await plans.updatePlan(
      tenantId, one.id, { summary: null, audience: '' }, one.version,
    );
    assert.equal(cleared.summary, null);
    assert.equal(cleared.audience, null);

    const two = await aPlan();
    const kept = await plans.updatePlan(tenantId, two.id, { name: 'Renamed' }, two.version);
    assert.equal(kept.summary, 'Before');
    assert.equal(kept.audience, 'Everyone');
  });

  it('empties a plan group description, and keeps it on a rename', async () => {
    const aGroup = () => insert('plan_groups', {
      tenant_id: tenantId, key: key(), name: 'A plan group', description: 'Before',
    });

    const one = await aGroup();
    const cleared = await plans.updatePlanGroup(
      tenantId, one.id, { description: null }, one.version,
    );
    assert.equal(cleared.description, null);

    const two = await aGroup();
    const kept = await plans.updatePlanGroup(tenantId, two.id, { name: 'Renamed' }, two.version);
    assert.equal(kept.description, 'Before');
  });

  it('empties an inclusion band description and domain, and keeps them on a rename', async () => {
    const aBand = () => insert('plan_feature_groups', {
      tenant_id: tenantId, name: 'A band', description: 'Before', domain_id: domainId,
    });

    const one = await aBand();
    const cleared = await plans.updateGroup(
      tenantId, one.id, { description: null, domainId: null }, one.version,
    );
    assert.equal(cleared.description, null);
    assert.equal(cleared.domainId, null);

    const two = await aBand();
    const kept = await plans.updateGroup(tenantId, two.id, { name: 'Renamed' }, two.version);
    assert.equal(kept.description, 'Before');
    assert.equal(kept.domainId, domainId);
  });

  it('empties an inclusion description, domain and standard, and keeps them on a rename', async () => {
    const standard = await aStandard();
    const aFeature = () => insert('plan_features', {
      tenant_id: tenantId, key: key(), name: 'An inclusion',
      description: 'Before', domain_id: domainId, standard_id: standard.id,
    });

    const one = await aFeature();
    const cleared = await plans.updateFeature(tenantId, one.id, {
      description: null, domainId: null, standardId: null,
    }, one.version);
    assert.equal(cleared.description, null);
    assert.equal(cleared.domainId, null);
    assert.equal(cleared.standardId, null);

    const two = await aFeature();
    const kept = await plans.updateFeature(tenantId, two.id, { name: 'Renamed' }, two.version);
    assert.equal(kept.description, 'Before');
    assert.equal(kept.domainId, domainId);
    assert.equal(kept.standardId, standard.id);
  });

  // --- onboarding ----------------------------------------------------------

  it('empties what a template step points at, and keeps it on a rename', async () => {
    const template = await insert('onboarding_templates', {
      tenant_id: tenantId, key: key(), name: 'A template',
    });
    const standard = await aStandard();
    const aStep = () => insert('onboarding_template_steps', {
      tenant_id: tenantId, template_id: template.id, position: 10, title: 'A step',
      detail: 'Before', domain_id: domainId, standard_id: standard.id,
    });

    const one = await aStep();
    const cleared = await onboarding.updateTemplateStep(tenantId, one.id, {
      detail: null, domainId: null, standardId: null,
    }, one.version);
    assert.equal(cleared.detail, null);
    assert.equal(cleared.domainId, null);
    assert.equal(cleared.standardId, null);

    const two = await aStep();
    const kept = await onboarding.updateTemplateStep(
      tenantId, two.id, { title: 'Renamed' }, two.version,
    );
    assert.equal(kept.detail, 'Before');
    assert.equal(kept.domainId, domainId);
    assert.equal(kept.standardId, standard.id);
  });

  it('unassigns a run step, and settling it otherwise leaves the assignee', async () => {
    const run = await insert('client_onboardings', {
      tenant_id: tenantId, client_id: clientId, name: 'A run',
    });
    const user = await insert('users', {
      tenant_id: tenantId, email: `clear-${randomUUID().slice(0, 8)}@example.com`, name: 'A User',
    });
    const aStep = () => insert('client_onboarding_steps', {
      tenant_id: tenantId, onboarding_id: run.id, position: 10, title: 'A step',
      assignee_user_id: user.id,
    });

    const one = await aStep();
    const cleared = await onboarding.settleStep(
      tenantId, one.id, { state: 'done', assigneeUserId: null }, one.version,
    );
    assert.equal(cleared.assigneeUserId, null);

    const two = await aStep();
    const kept = await onboarding.settleStep(
      tenantId, two.id, { state: 'done' }, two.version,
    );
    assert.equal(kept.assigneeUserId, user.id);
  });
});
