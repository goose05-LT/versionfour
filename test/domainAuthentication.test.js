// What EasyDMARC says about a client's sending domains. Pure, so no
// network.
//
// The shapes here are from the published EasyDMARC OpenAPI document,
// read on 25/11/2026 (docs/EASYDMARC.md). Both response envelopes are
// tested because the spec and the getting started guide disagree about
// which one the API returns.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PRODUCTS,
  PRODUCT_KEYS,
  coverageFor,
  domainFrom,
  groupRows,
  productFor,
  readingFrom,
  rowsFrom,
  sentenceFor,
  totalFrom,
} from '../src/domain/domainAuthentication.js';

function domain(overrides = {}) {
  return {
    domain: 'example.com',
    type: 'sending',
    policy: 'reject',
    domain_verified: true,
    spf: 'valid',
    dkim: 'valid',
    dmarc: 'valid',
    volume: 1200,
    spf_pass_rate: 98.5,
    dkim_pass_rate: 99.1,
    dmarc_compliance: { overall_compliance: 97.4 },
    ...overrides,
  };
}

describe('the two published envelopes', () => {
  it('reads the one the OpenAPI document describes', () => {
    assert.equal(rowsFrom({ data: [domain()], meta: { total: 1 } }).length, 1);
    assert.equal(totalFrom({ data: [], meta: { total: 127 } }), 127);
  });

  it('reads the one the getting started guide shows', () => {
    assert.equal(rowsFrom({ items: [domain()], total: 127 }).length, 1);
    assert.equal(totalFrom({ items: [], total: 127 }), 127);
  });

  it('returns nothing rather than throwing when the shape is new', () => {
    // A sync that falls over because a vendor renamed a key takes a
    // client's documentation down with it.
    assert.deepEqual(rowsFrom(null), []);
    assert.deepEqual(rowsFrom({ rows: [domain()] }), []);
    assert.equal(totalFrom(null), null);
  });
});

describe('domainFrom', () => {
  it('counts a sending domain at reject as enforcing', () => {
    assert.equal(domainFrom(domain()).enforcing, true);
    assert.equal(domainFrom(domain({ policy: 'quarantine' })).enforcing, true);
  });

  it('does not count p=none as enforcement', () => {
    // It asks for reports and tells no receiver to do anything.
    assert.equal(domainFrom(domain({ policy: 'none' })).enforcing, false);
  });

  it('does not count a parked domain as enforcing, whatever its policy', () => {
    const parked = domainFrom(domain({ type: 'parked', policy: 'reject' }));
    assert.equal(parked.enforcing, false, 'a parked domain at reject says nothing about sending');
    assert.equal(parked.policy, 'reject', 'but the policy is still reported');
  });

  it('treats an absent policy as missing rather than as nothing', () => {
    assert.equal(domainFrom({ domain: 'x.com', type: 'sending' }).policy, 'missing');
  });

  it('keeps the pass rates and the compliance figure', () => {
    const d = domainFrom(domain());
    assert.equal(d.spfPassRate, 98.5);
    assert.equal(d.dkimPassRate, 99.1);
    assert.equal(d.compliance, 97.4);
  });

  it('reads an absent rate as null, not as zero', () => {
    const d = domainFrom(domain({ spf_pass_rate: undefined, dmarc_compliance: undefined }));
    assert.equal(d.spfPassRate, null);
    assert.equal(d.compliance, null);
  });
});

describe('readingFrom', () => {
  const payload = {
    data: [
      domain({ domain: 'a.com', type: 'sending', policy: 'reject' }),
      domain({ domain: 'b.com', type: 'sending', policy: 'quarantine' }),
      domain({ domain: 'c.com', type: 'sending', policy: 'none' }),
      domain({ domain: 'd.com', type: 'sending', policy: 'missing' }),
      domain({ domain: 'e.com', type: 'parked', policy: 'reject' }),
    ],
  };

  it('counts sending and parked apart', () => {
    const r = readingFrom(payload);
    assert.equal(r.domainsTotal, 5);
    assert.equal(r.sendingTotal, 4);
    assert.equal(r.parkedTotal, 1);
  });

  it('counts the policies of the sending domains only', () => {
    const r = readingFrom(payload);
    // e.com is parked and at reject, and must not be in this number.
    assert.equal(r.rejectCount, 1);
    assert.equal(r.quarantineCount, 1);
    assert.equal(r.noneCount, 1);
    assert.equal(r.missingCount, 1);
  });

  it('keeps missing apart from none', () => {
    const r = readingFrom(payload);
    assert.notEqual(r.missingCount, r.noneCount + r.missingCount);
    assert.equal(r.noneCount, 1, 'a record set to monitor');
    assert.equal(r.missingCount, 1, 'no record at all');
  });

  it('counts an invalid record as its own thing', () => {
    const r = readingFrom({ data: [domain({ policy: 'invalid' })] });
    assert.equal(r.invalidCount, 1);
    assert.equal(r.missingCount, 0, 'a record that does not parse is not an absent one');
  });

  it('carries the window the figures were measured over', () => {
    const r = readingFrom(payload, { window: { start: '2026-10-26', end: '2026-11-25' } });
    assert.equal(r.windowStart, '2026-10-26');
    assert.equal(r.windowEnd, '2026-11-25');
  });

  it('averages only the domains that reported a compliance figure', () => {
    const r = readingFrom({
      data: [
        domain({ dmarc_compliance: { overall_compliance: 100 } }),
        domain({ dmarc_compliance: { overall_compliance: 50 } }),
        domain({ dmarc_compliance: undefined }),
      ],
    });
    assert.equal(r.overallCompliance, 75, 'the third is absent, not zero');
  });

  it('reports no compliance figure at all rather than zero', () => {
    const r = readingFrom({ data: [domain({ dmarc_compliance: undefined })] });
    assert.equal(r.overallCompliance, null);
  });

  it('handles an organisation with no domains', () => {
    const r = readingFrom({ data: [] });
    assert.equal(r.domainsTotal, 0);
    assert.equal(r.sendingTotal, 0);
  });
});

describe('coverageFor', () => {
  const reading = (overrides = {}) => ({
    sendingTotal: 4, rejectCount: 2, quarantineCount: 1, noneCount: 1,
    missingCount: 0, overallCompliance: 92.5,
    windowStart: '2026-10-26', windowEnd: '2026-11-25',
    fetchedAt: '2026-11-25T02:00:00Z',
    ...overrides,
  });

  it('says nobody has mapped it when nothing answers the feature', () => {
    assert.equal(coverageFor({ sourceKey: null, reading: reading(), linked: true }).state, 'notMapped');
  });

  it('says not joined before it says not synced', () => {
    assert.equal(coverageFor({ sourceKey: 'dmarc', reading: null, linked: false }).state, 'notJoined');
    assert.equal(coverageFor({ sourceKey: 'dmarc', reading: null, linked: true }).state, 'notSynced');
  });

  it('is partial when some sending domains enforce and some do not', () => {
    // Three of four. Neither protected nor unprotected, and the state
    // somebody actually has to act on.
    const r = coverageFor({ sourceKey: 'dmarc', reading: reading(), linked: true });
    assert.equal(r.state, 'partial');
    assert.equal(r.count, 3);
    assert.equal(r.detail, '3 of 4 sending domains at enforcement');
  });

  it('is active only when every sending domain enforces', () => {
    const r = coverageFor({
      sourceKey: 'dmarc',
      reading: reading({ rejectCount: 3, quarantineCount: 1, noneCount: 0 }),
      linked: true,
    });
    assert.equal(r.state, 'active');
    assert.equal(r.count, 4);
  });

  it('is inactive when none of them does', () => {
    const r = coverageFor({
      sourceKey: 'dmarc',
      reading: reading({ rejectCount: 0, quarantineCount: 0, noneCount: 4 }),
      linked: true,
    });
    assert.equal(r.state, 'inactive');
  });

  it('says so when the organisation has no sending domains at all', () => {
    const r = coverageFor({
      sourceKey: 'dmarc',
      reading: reading({ sendingTotal: 0, rejectCount: 0, quarantineCount: 0, noneCount: 0 }),
      linked: true,
    });
    assert.equal(r.state, 'inactive');
    assert.match(r.detail, /no sending domains/);
  });

  it('never gives a compliance percentage without the dates it covers', () => {
    const withWindow = coverageFor({ sourceKey: 'dmarc', reading: reading(), linked: true });
    assert.equal(withWindow.compliance, 92.5);
    assert.deepEqual(withWindow.window, { start: '2026-10-26', end: '2026-11-25' });

    const without = coverageFor({
      sourceKey: 'dmarc',
      reading: reading({ windowStart: null, windowEnd: null }),
      linked: true,
    });
    assert.equal(without.window, null);
  });

  it('has a sentence for every state, and names no vendor for notMapped', () => {
    for (const state of ['active', 'partial', 'inactive', 'notSynced', 'notJoined', 'notMapped']) {
      assert.equal(typeof sentenceFor(state), 'string');
    }
    assert.ok(!/easydmarc/i.test(sentenceFor('notMapped')));
    assert.equal(sentenceFor('nonsense'), null);
  });
});

test('the product catalogue has the same shape as the Huntress one', () => {
  assert.deepEqual([...PRODUCT_KEYS], ['dmarc']);
  for (const product of PRODUCTS) {
    assert.equal(typeof product.name, 'string');
    assert.equal(typeof product.unit, 'string');
    assert.equal(typeof product.blurb, 'string');
    assert.equal(productFor(product.key), product);
  }
  assert.equal(productFor('edr'), null, 'a Huntress key is not an EasyDMARC product');
});

describe('groupRows', () => {
  it('splits one organisation read across the groups underneath it', () => {
    // The whole reason the sync is one call per organisation rather
    // than one per client.
    const byGroup = groupRows([
      { domain: 'bourkes.com.au', domain_group: 'BOURKES' },
      { domain: 'coreexploration.com.au', domain_group: 'CORE LITHIUM' },
      { domain: 'beamml.com.au', domain_group: 'BEAM MEDICOLEGAL' },
      { domain: 'core2.com.au', domain_group: 'CORE LITHIUM' },
    ]);
    assert.equal(byGroup.size, 3);
    assert.deepEqual(byGroup.get('CORE LITHIUM').map((d) => d.domain),
      ['coreexploration.com.au', 'core2.com.au']);
  });

  it('collects the domains filed under no group rather than losing them', () => {
    const byGroup = groupRows([
      { domain: 'a.com', domain_group: 'BOURKES' },
      { domain: 'b.com' },
      { domain: 'c.com', domain_group: '' },
    ]);
    assert.equal(byGroup.get(null).length, 2, 'a domain belonging to nobody is still counted');
  });

  it('survives an empty read', () => {
    assert.equal(groupRows([]).size, 0);
    assert.equal(groupRows().size, 0);
  });
});

test('a domain keeps the group it is filed under', () => {
  // Nothing about coreexploration.com.au says Core Lithium, so the
  // group is the only thing that attributes it to a client.
  const d = domainFrom({ domain: 'coreexploration.com.au', type: 'sending', domain_group: 'CORE LITHIUM' });
  assert.equal(d.group, 'CORE LITHIUM');
  assert.equal(domainFrom({ domain: 'x.com' }).group, null);
});

// --- the plain domain list -----------------------------------------------
//
// 08/12/2026. POST /v1/domains/overview has never once answered: ten
// request shapes, all 422. GET /v1/domains answers straight away, so
// that is the source now. It spells its fields in camel case where the
// overview spelled them in snake, and it carries the group id as well
// as the group name.

describe('a row from the plain domain list', () => {
  const row = {
    domain: 'bourkes.com.au',
    type: 'sending',
    policy: 'reject',
    domainVerified: true,
    domainGroup: 'BOURKES',
    domainGroupId: 'dmngrp_67457f052750d56713945475',
  };

  it('is read the same as a row from the overview was', () => {
    const d = domainFrom(row);
    assert.equal(d.domain, 'bourkes.com.au');
    assert.equal(d.type, 'sending');
    assert.equal(d.policy, 'reject');
    assert.equal(d.enforcing, true);
    assert.equal(d.verified, true);
    assert.equal(d.group, 'BOURKES');
  });

  it('keeps the group id, which the overview never gave', () => {
    assert.equal(domainFrom(row).groupId, 'dmngrp_67457f052750d56713945475');
    assert.equal(domainFrom({ domain: 'x.com', domain_group: 'BOURKES' }).groupId, null);
  });

  it('says it does not know the compliance rather than saying nil', () => {
    // The whole point. A zero here would read as "none of this client's
    // mail is compliant", which is a different and much worse claim
    // than "EasyDMARC was not asked".
    const d = domainFrom(row);
    assert.equal(d.compliance, null);
    assert.equal(d.spfPassRate, null);
    assert.equal(d.dkimPassRate, null);
    assert.equal(d.volume, null);
    assert.equal(d.spf, null);
  });

  it('counts the same way the overview rows did', () => {
    const reading = readingFrom({ data: [row, { ...row, domain: 'parked.com.au', type: 'parked' }] });
    assert.equal(reading.domainsTotal, 2);
    assert.equal(reading.sendingTotal, 1);
    assert.equal(reading.parkedTotal, 1);
    assert.equal(reading.rejectCount, 1);
    // No window, because this list is not measured over one.
    assert.equal(reading.windowStart, null);
    assert.equal(reading.windowEnd, null);
    assert.equal(reading.overallCompliance, null);
  });

  it('is filed under both the id and the name, so either finds it', () => {
    const byGroup = groupRows([row]);
    assert.equal(byGroup.get('dmngrp_67457f052750d56713945475').length, 1);
    assert.equal(byGroup.get('BOURKES').length, 1);
    assert.equal(byGroup.get(null), undefined, 'it belongs to somebody');
  });

  it('is still counted as nobody\'s when it names no group at all', () => {
    const byGroup = groupRows([{ domain: 'orphan.com.au', type: 'sending' }]);
    assert.equal(byGroup.get(null).length, 1);
  });
});

test('a coverage line with no compliance figure carries no window either', () => {
  // The two go together: a percentage with no dates under it is a
  // number nobody can check, and dates with no percentage are noise.
  const line = coverageFor({
    sourceKey: 'dmarc',
    linked: true,
    reading: {
      sendingTotal: 2, rejectCount: 2, quarantineCount: 0, overallCompliance: null,
      windowStart: null, windowEnd: null, fetchedAt: '2026-12-08T00:00:00.000Z',
    },
  });
  assert.equal(line.state, 'active');
  assert.equal(line.compliance, null);
  assert.equal(line.window, null);
});
