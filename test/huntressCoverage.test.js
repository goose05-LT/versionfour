// What Huntress says about a client, shaped. Pure, so no network.
//
// The payload shapes here are copied from the published Huntress OpenAPI
// document, read on 25/11/2026 (docs/HUNTRESS.md). Every quirk tested is
// one the contract actually has, including actual_usages being typed as
// a string and documented as an object.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PRODUCTS,
  PRODUCT_KEYS,
  ageInDays,
  coverageFor,
  productFor,
  sentenceFor,
  summaryFrom,
  usageFrom,
} from '../src/domain/huntressCoverage.js';

// GET /v1/organizations, one row.
function organisation(overrides = {}) {
  return {
    id: 7,
    name: 'QSM Fabrication',
    agents_count: 42,
    sat_learner_count: 25,
    billable_identity_count: 100,
    logs_sources_count: 5,
    ...overrides,
  };
}

// The actual_usages example from the published document.
function usages(overrides = {}) {
  return {
    siem: { billable_log_sources_count: 5, retention: '90/7' },
    edr: {
      billable_agents_count: 42,
      unresponsive_agents_count: 2,
      outdated_agents_count: 1,
      isolated_agents_count: 0,
    },
    sat: { learners_count: 25 },
    ispm: [{ type: 'microsoft', identity_provider_tenant_id: 'abcd', billable_identities_count: 100 }],
    itdr: [
      { type: 'microsoft', identity_provider_tenant_id: 'abcd', billable_identities_count: 100 },
      { type: 'google', identity_provider_tenant_id: 'efgh', billable_identities_count: 50 },
    ],
    ...overrides,
  };
}

describe('summaryFrom', () => {
  it('reads the counts the list call carries for free', () => {
    assert.deepEqual(summaryFrom(organisation()), {
      orgId: '7',
      orgName: 'QSM Fabrication',
      agentsCount: 42,
      satLearnerCount: 25,
      billableIdentityCount: 100,
      logSourcesCount: 5,
    });
  });

  it('reads an absent count as null and a zero as zero', () => {
    const row = summaryFrom(organisation({ agents_count: 0, sat_learner_count: undefined }));
    assert.equal(row.agentsCount, 0, 'Huntress said zero agents, which is a finding');
    assert.equal(row.satLearnerCount, null, 'nobody said, which is not the same thing');
  });
});

describe('usageFrom', () => {
  it('returns null when actual_usages is absent, because the call did not answer', () => {
    assert.equal(usageFrom(organisation()), null);
    assert.equal(usageFrom({}), null);
  });

  it('reads the active products from the keys Huntress returned', () => {
    const u = usageFrom(organisation({ actual_usages: usages() }));
    assert.deepEqual(u.products.sort(), ['edr', 'ispm', 'itdr', 'sat', 'siem']);
  });

  it('parses actual_usages when it arrives as a string', () => {
    // The spec types the field as a string and documents it with an
    // object. Both are handled rather than one being assumed.
    const u = usageFrom(organisation({ actual_usages: JSON.stringify(usages()) }));
    assert.deepEqual(u.products.sort(), ['edr', 'ispm', 'itdr', 'sat', 'siem']);
  });

  it('does not treat an empty per tenant array as an active product', () => {
    const u = usageFrom(organisation({ actual_usages: usages({ itdr: [] }) }));
    assert.ok(!u.products.includes('itdr'));
  });

  it('reports no active products as an empty list, not as nothing read', () => {
    const u = usageFrom(organisation({ actual_usages: {} }));
    assert.deepEqual(u.products, []);
    assert.notEqual(u, null, 'the call answered, and the answer was none');
  });

  it('adds the identities up across identity provider tenants', () => {
    const u = usageFrom(organisation({ actual_usages: usages() }));
    assert.equal(u.counts.itdr, 150);
    assert.equal(u.counts.ispm, 100);
  });

  it('carries the EDR health numbers, which the list call cannot', () => {
    const u = usageFrom(organisation({ actual_usages: usages() }));
    assert.deepEqual(u.health, {
      unresponsiveAgents: 2,
      outdatedAgents: 1,
      isolatedAgents: 0,
    });
  });

  it('keeps the payload whole, so a field Huntress adds is already stored', () => {
    const u = usageFrom(organisation({ actual_usages: usages() }));
    assert.equal(u.raw.siem.retention, '90/7');
  });

  it('survives rubbish in the field rather than taking the sync down', () => {
    assert.equal(usageFrom(organisation({ actual_usages: 'not json' })), null);
    assert.equal(usageFrom(organisation({ actual_usages: 12 })), null);
  });
});

describe('coverageFor', () => {
  const synced = {
    agentsCount: 42,
    satLearnerCount: 25,
    billableIdentityCount: 150,
    logSourcesCount: 5,
    summaryFetchedAt: '2026-11-25T02:00:00Z',
    products: ['edr', 'sat', 'itdr', 'ispm', 'siem'],
    usage: usageFrom(organisation({ actual_usages: usages() })),
    usageFetchedAt: '2026-11-25T02:05:00Z',
  };

  it('says nobody has mapped it when no product answers the feature', () => {
    const r = coverageFor({ sourceKey: null, coverage: synced, linked: true });
    assert.equal(r.state, 'notMapped');
    assert.equal(r.count, null);
  });

  it('says not joined before it says not synced', () => {
    // Our gap, and a different gap from nobody having run the sync.
    const r = coverageFor({ sourceKey: 'edr', coverage: null, linked: false });
    assert.equal(r.state, 'notJoined');
  });

  it('says not synced when the client is joined and nothing has been read', () => {
    const r = coverageFor({ sourceKey: 'edr', coverage: null, linked: true });
    assert.equal(r.state, 'notSynced');
    assert.equal(r.count, null, 'no count, because there is no reading');
  });

  it('reports a product Huntress lists as active, with its count', () => {
    const r = coverageFor({ sourceKey: 'edr', coverage: synced, linked: true });
    assert.equal(r.state, 'active');
    assert.equal(r.count, 42);
    assert.equal(r.asOf, '2026-11-25T02:05:00Z');
  });

  it('gives EDR health only for EDR, and only when it is on', () => {
    assert.equal(coverageFor({ sourceKey: 'edr', coverage: synced, linked: true }).health.unresponsiveAgents, 2);
    assert.equal(coverageFor({ sourceKey: 'sat', coverage: synced, linked: true }).health, null);

    const off = { ...synced, products: ['sat'] };
    assert.equal(coverageFor({ sourceKey: 'edr', coverage: off, linked: true }).health, null,
      'an inactive product with zero unresponsive agents would read as healthy');
  });

  it('reports a product Huntress did not list as inactive, with no count', () => {
    const off = { ...synced, products: ['sat'] };
    const r = coverageFor({ sourceKey: 'edr', coverage: off, linked: true });
    assert.equal(r.state, 'inactive');
    assert.equal(r.count, null, 'a count next to "not running it" reads as running it');
  });

  it('will not claim a product is on from the quick read alone', () => {
    // 42 agents is not the same statement as "this client runs EDR". An
    // organisation with three agents left from a trial has agents and
    // no product.
    const quick = { ...synced, products: null, usage: null, usageFetchedAt: null };
    const r = coverageFor({ sourceKey: 'edr', coverage: quick, linked: true });
    assert.equal(r.state, 'pending');
    assert.equal(r.count, 42, 'the count is real and is shown');
    assert.equal(r.asOf, '2026-11-25T02:00:00Z');
  });

  it('distinguishes pending from inactive, which is the whole point', () => {
    const quick = { ...synced, products: null };
    const none = { ...synced, products: [] };
    assert.equal(coverageFor({ sourceKey: 'edr', coverage: quick, linked: true }).state, 'pending');
    assert.equal(coverageFor({ sourceKey: 'edr', coverage: none, linked: true }).state, 'inactive');
  });

  it('falls back to the summary count when the detail has none', () => {
    const r = coverageFor({
      sourceKey: 'siem',
      coverage: { ...synced, usage: { ...synced.usage, counts: {} } },
      linked: true,
    });
    assert.equal(r.count, 5);
  });
});

describe('the product catalogue', () => {
  it('has no email security, because Huntress publishes no count for it', () => {
    assert.ok(!PRODUCT_KEYS.includes('email_security'));
    assert.ok(!PRODUCT_KEYS.includes('mes'));
  });

  it('covers the five products actual_usages reports', () => {
    assert.deepEqual([...PRODUCT_KEYS].sort(), ['edr', 'ispm', 'itdr', 'sat', 'siem']);
  });

  it('names and describes every one', () => {
    for (const product of PRODUCTS) {
      assert.equal(typeof product.name, 'string');
      assert.equal(typeof product.unit, 'string');
      assert.equal(productFor(product.key), product);
    }
    assert.equal(productFor('nonsense'), null);
    assert.equal(productFor(null), null);
  });

  it('has a sentence for every state', () => {
    for (const state of ['active', 'inactive', 'pending', 'notSynced', 'notJoined', 'notMapped']) {
      assert.equal(typeof sentenceFor(state), 'string');
    }
    assert.equal(sentenceFor('nonsense'), null);
  });

  it('does not name Huntress in the sentence for an unmapped row', () => {
    // Most unmapped rows are ones Huntress could never answer. Domain
    // Authentication is EasyDMARC's and Password Management is somebody
    // else's again, so "no Huntress product answers this" would send
    // whoever read it to the wrong screen.
    assert.ok(!/huntress/i.test(sentenceFor('notMapped')), sentenceFor('notMapped'));
  });
});

test('ageInDays states the age rather than deciding it is fine', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  assert.equal(ageInDays('2026-11-25T02:00:00Z', now), 0);
  assert.equal(ageInDays('2026-11-21T02:00:00Z', now), 4);
  assert.equal(ageInDays(null, now), null);
  assert.equal(ageInDays('not a date', now), null);
  // A clock skew must not render as a reading from the future.
  assert.equal(ageInDays('2026-11-26T02:00:00Z', now), 0);
});
