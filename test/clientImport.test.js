import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_FILTER,
  changesBetween,
  decide,
  excludedSummary,
  label,
  normaliseFilter,
  normaliseHaloClient,
  planImport,
  statusFor,
} from '../src/domain/clientImport.js';

// Shaped like the real GET /Client payload, field names taken from
// docs/HALO_CLIENTS.md rather than guessed.
function haloClient(overrides = {}) {
  return {
    id: 1000,
    name: 'Example Pty Ltd',
    toplevel_id: 482,
    toplevel_name: 'Managed Services - Corporate Clients',
    inactive: false,
    customer_relationship: [{ id: 1, name: 'Customer' }],
    customertype: 0,
    is_account: false,
    is_vip: false,
    stopped: 0,
    itglue_id: '',
    xeroid: '',
    xero_tenant_id: '',
    accountsid: '',
    colour: '#9FCF67',
    logo: '',
    ...overrides,
  };
}

describe('normaliseHaloClient', () => {
  it('keeps the Halo id as the spine', () => {
    assert.equal(normaliseHaloClient(haloClient({ id: 743 })).haloId, 743);
  });

  it('trims the leading spaces Halo names often carry', () => {
    assert.equal(normaliseHaloClient(haloClient({ name: '  Example  Pty Ltd ' })).name, 'Example Pty Ltd');
  });

  it('turns empty strings into null rather than storing blanks', () => {
    const client = normaliseHaloClient(haloClient({ itglue_id: '', xeroid: '   ' }));
    assert.equal(client.itglueId, null);
    assert.equal(client.xeroId, null);
  });

  it('keeps itglue_id when it is there, because it is the migration join', () => {
    assert.equal(normaliseHaloClient(haloClient({ itglue_id: 'IG-4421' })).itglueId, 'IG-4421');
  });

  it('carries the external ids Halo already holds', () => {
    const client = normaliseHaloClient(haloClient({
      xeroid: 'XR-1', xero_tenant_id: 'XT-2', accountsid: 'E-87328',
    }));
    assert.equal(client.xeroId, 'XR-1');
    assert.equal(client.xeroTenantId, 'XT-2');
    assert.equal(client.accountsId, 'E-87328');
  });

  it('puts the rest in body rather than inventing columns', () => {
    const client = normaliseHaloClient(haloClient({
      colour: '#123456',
      sentinel_subscription_id: 'sub-1',
      customer_relationship: [{ id: 1, name: ' Customer ' }],
    }));
    assert.equal(client.body.colour, '#123456');
    assert.equal(client.body.sentinel.subscriptionId, 'sub-1');
    assert.deepEqual(client.body.customerRelationship, [{ id: 1, name: 'Customer' }]);
  });

  it('reads booleans strictly, so a missing flag is false not undefined', () => {
    const client = normaliseHaloClient({ id: 1, name: 'X', toplevel_id: 482 });
    assert.equal(client.haloInactive, false);
    assert.equal(client.isVip, false);
    assert.equal(client.isAccount, false);
  });

  it('refuses a record with no usable id', () => {
    assert.equal(normaliseHaloClient({ name: 'No id' }), null);
    assert.equal(normaliseHaloClient(null), null);
    assert.equal(normaliseHaloClient('a string'), null);
  });
});

describe('the default filter', () => {
  it('imports the two managed services top levels and nothing else', () => {
    assert.deepEqual([...DEFAULT_FILTER.topLevelIds], [482, 722]);
  });

  it('takes inactive clients in rather than dropping them', () => {
    assert.equal(DEFAULT_FILTER.includeInactive, true);
  });

  it('normalises rubbish into something usable', () => {
    const rules = normaliseFilter({ topLevelIds: ['482', 482, 'abc', 722] });
    assert.deepEqual(rules.topLevelIds, [482, 722]);
  });

  it('falls back to the default when given nothing', () => {
    // Normalising sorts, so the stored order never changes the comparison.
    assert.deepEqual(normaliseFilter(undefined).topLevelIds, [482, 722]);
    assert.deepEqual(normaliseFilter({}).topLevelIds, [482, 722]);
  });
});

describe('decide', () => {
  const run = (overrides, filter) => decide(normaliseHaloClient(haloClient(overrides)), filter);

  it('imports a corporate managed services client', () => {
    assert.equal(run({ toplevel_id: 482 }).include, true);
  });

  it('imports an enterprise managed services client', () => {
    assert.equal(run({ toplevel_id: 722 }).include, true);
  });

  it('refuses prospects and ex-clients', () => {
    assert.equal(run({ toplevel_id: 1 }).include, false);
    assert.equal(run({ toplevel_id: 157 }).include, false);
  });

  it('refuses invoicing only, personal customers and website clients', () => {
    for (const id of [158, 160, 154]) {
      assert.equal(run({ toplevel_id: id }).include, false, `top level ${id}`);
    }
  });

  it('says why in words a person can read', () => {
    assert.match(run({ toplevel_id: 1 }).reason, /top level 1 is not imported/);
  });

  // The trap from HALO_CLIENTS.md, which is the whole reason the top level
  // gate comes before the status gate.
  it('keeps out client id 1 "do not use", which the status gate would let in', () => {
    const junk = normaliseHaloClient(haloClient({
      id: 1, name: 'do not use', toplevel_id: 156, inactive: false,
    }));
    // Its inactive flag is false, so a status-only filter imports it and
    // looks like it worked. The top level gate is what actually stops it.
    assert.equal(junk.haloInactive, false);
    assert.equal(decide(junk).include, false);

    // Switch Internal Use Only on and it arrives, along with seven other
    // junk rows. That is why 156 is not in the default.
    assert.equal(decide(junk, { topLevelIds: [482, 722, 156] }).include, true);
  });

  it('imports an inactive client, marked inactive', () => {
    const client = normaliseHaloClient(haloClient({ inactive: true }));
    assert.equal(decide(client).include, true);
    assert.match(decide(client).reason, /inactive in Halo/);
    assert.equal(statusFor(client), 'inactive');
  });

  it('drops inactive clients only when asked to', () => {
    const client = normaliseHaloClient(haloClient({ inactive: true }));
    assert.equal(decide(client, { includeInactive: false }).include, false);
  });

  it('refuses an accounts-only shell by default', () => {
    assert.equal(run({ is_account: true }).include, false);
    assert.match(run({ is_account: true }).reason, /accounts-only/);
  });

  it('keeps an accounts-only shell when the rule is switched off', () => {
    const filter = { ...DEFAULT_FILTER, excludeAccountsOnly: false };
    assert.equal(run({ is_account: true }, filter).include, true);
  });

  it('refuses a record with no top level or no name', () => {
    assert.equal(run({ toplevel_id: null }).include, false);
    assert.equal(run({ name: '   ' }).include, false);
  });
});

describe('customer type, relationship and stopped', () => {
  // Real values from Halo lookup 33, read from the live tenant.
  const customerTypes = [
    { id: 33, name: 'Managed Services - Standard' },
    { id: 34, name: 'Managed Services - Premium' },
    { id: 30, name: 'Services Only Client' },
  ];
  const relationships = [
    { id: 1, name: 'Customer' },
    { id: 2, name: 'Managed Support' },
    { id: 3, name: 'Managed Security' },
  ];
  const lookups = { customerTypes, relationships };

  const client = (overrides = {}) => label(
    normaliseHaloClient(haloClient(overrides)),
    lookups,
  );

  it('reads the customer type off the record', () => {
    assert.equal(client({ customertype: 34 }).customerType, 34);
  });

  it('names the type from the lookup, so a reason is readable', () => {
    const c = client({ customertype: 34 });
    assert.equal(c.customerTypeName, 'Managed Services - Premium');
    const verdict = decide(c, { topLevelIds: [482], customerTypeIds: [33] });
    assert.equal(verdict.include, false);
    assert.match(verdict.reason, /Managed Services - Premium is not imported/);
  });

  it('treats an empty type list as any, not as none', () => {
    assert.equal(decide(client({ customertype: 34 }), { topLevelIds: [482] }).include, true);
    assert.equal(decide(client({ customertype: 0 }), { topLevelIds: [482] }).include, true);
  });

  it('keeps only the chosen types when some are chosen', () => {
    const filter = { topLevelIds: [482], customerTypeIds: [33, 34] };
    assert.equal(decide(client({ customertype: 34 }), filter).include, true);
    assert.equal(decide(client({ customertype: 30 }), filter).include, false);
  });

  it('matches a client holding any one of the chosen relationships', () => {
    const c = client({ customer_relationship: [{ id: 1, name: 'Customer' }, { id: 2, name: 'Managed Support' }] });
    assert.deepEqual(c.relationshipIds, [1, 2]);
    assert.equal(decide(c, { topLevelIds: [482], relationshipIds: [3] }).include, false);
    assert.equal(decide(c, { topLevelIds: [482], relationshipIds: [2] }).include, true);
    assert.equal(decide(c, { topLevelIds: [482], relationshipIds: [2, 3] }).include, true);
  });

  it('refuses a client with no relationships when some are required', () => {
    const c = client({ customer_relationship: [] });
    assert.equal(decide(c, { topLevelIds: [482], relationshipIds: [1] }).include, false);
  });

  it('treats stopped as its own fact, separate from inactive', () => {
    const stopped = client({ stopped: 1, inactive: false });
    assert.equal(stopped.haloInactive, false);
    assert.equal(decide(stopped, { topLevelIds: [482] }).include, true);
    assert.equal(decide(stopped, { topLevelIds: [482], includeStopped: false }).include, false);
    // And a client that is merely inactive is not caught by the stopped rule.
    const inactive = client({ stopped: 0, inactive: true });
    assert.equal(decide(inactive, { topLevelIds: [482], includeStopped: false }).include, true);
  });

  it('carries the chosen ids through normaliseFilter', () => {
    const rules = normaliseFilter({ customerTypeIds: ['34', 33, 'x'], relationshipIds: [2] });
    assert.deepEqual(rules.customerTypeIds, [33, 34]);
    assert.deepEqual(rules.relationshipIds, [2]);
    assert.equal(rules.includeStopped, true);
  });

  it('plans with the lookups so excluded reasons carry names', () => {
    const plan = planImport(
      [haloClient({ id: 1, customertype: 30 })],
      [],
      { topLevelIds: [482], customerTypeIds: [34] },
      lookups,
    );
    assert.equal(plan.counts.excluded, 1);
    assert.match(plan.excluded[0].reason, /Services Only Client/);
  });

  it('never offers to create a second us', () => {
    // Our own company is linked to a Halo client on purpose and is kept
    // out of `existing` on purpose, so without this the record would
    // read as new and the import would offer to create us as a client.
    const plan = planImport(
      [haloClient({ id: 12, name: 'Lindentech' })],
      [],
      { topLevelIds: [482] },
      { ...lookups, selfHaloId: 12 },
    );
    assert.equal(plan.counts.create, 0);
    assert.equal(plan.counts.excluded, 1);
    assert.match(plan.excluded[0].reason, /our own company/);
  });

  it('says it is us rather than whichever filter rule caught it', () => {
    // On 26/11/2026 Lindentech sits in 156 Internal Use Only, which the
    // filter excludes anyway. "top level 156 is not imported" is true
    // and useless: it sends somebody off to change the filter.
    const plan = planImport(
      [haloClient({ id: 12, name: 'Lindentech', toplevel_id: 156, toplevel_name: 'Internal Use Only' })],
      [],
      { topLevelIds: [482] },
      { ...lookups, selfHaloId: 12 },
    );
    assert.match(plan.excluded[0].reason, /our own company/);
  });

  it('leaves everybody else alone when nothing is linked', () => {
    const plan = planImport([haloClient({ id: 12 })], [], { topLevelIds: [482] }, lookups);
    assert.equal(plan.counts.create, 1);
  });
});

describe('changesBetween', () => {
  const incoming = normaliseHaloClient(haloClient({ name: 'New Name', is_vip: true }));

  it('finds nothing when nothing changed', () => {
    const same = normaliseHaloClient(haloClient());
    assert.deepEqual(changesBetween({ ...same, status: 'active' }, same), []);
  });

  it('names the field, the before and the after', () => {
    const current = { ...normaliseHaloClient(haloClient()), status: 'active' };
    const changes = changesBetween(current, incoming);
    const name = changes.find((c) => c.field === 'name');
    assert.deepEqual(name, { field: 'name', before: 'Example Pty Ltd', after: 'New Name' });
    assert.ok(changes.some((c) => c.field === 'isVip'));
  });

  it('reports a move to inactive as a status change', () => {
    const current = { ...normaliseHaloClient(haloClient()), status: 'active' };
    const nowInactive = normaliseHaloClient(haloClient({ inactive: true }));
    const changes = changesBetween(current, nowInactive);
    assert.ok(changes.some((c) => c.field === 'status' && c.after === 'inactive'));
  });

  it('never proposes a status change away from archived', () => {
    const archived = { ...normaliseHaloClient(haloClient()), status: 'archived' };
    const changes = changesBetween(archived, normaliseHaloClient(haloClient()));
    assert.equal(changes.some((c) => c.field === 'status'), false);
  });
});

describe('planImport', () => {
  const existing = (overrides = {}) => ({
    ...normaliseHaloClient(haloClient()),
    status: 'active',
    ...overrides,
  });

  it('creates what is new', () => {
    const plan = planImport([haloClient({ id: 10 }), haloClient({ id: 11 })], []);
    assert.equal(plan.counts.create, 2);
    assert.equal(plan.counts.update, 0);
  });

  it('leaves alone what has not changed', () => {
    const plan = planImport([haloClient()], [existing()]);
    assert.equal(plan.counts.unchanged, 1);
    assert.equal(plan.counts.create, 0);
    assert.equal(plan.counts.update, 0);
  });

  it('updates what changed, and says what', () => {
    const plan = planImport([haloClient({ name: 'Renamed Ltd' })], [existing()]);
    assert.equal(plan.counts.update, 1);
    assert.deepEqual(plan.update[0].changes.map((c) => c.field), ['name']);
  });

  it('moves a client to inactive when Halo does', () => {
    const plan = planImport([haloClient({ inactive: true })], [existing()]);
    assert.equal(plan.update[0].status, 'inactive');
  });

  it('never touches an archived client, and reports the disagreement', () => {
    const plan = planImport([haloClient({ name: 'Back Again' })], [existing({ status: 'archived' })]);
    assert.equal(plan.counts.update, 0);
    assert.equal(plan.counts.blocked, 1);
    assert.match(plan.blocked[0].reason, /archived here/);
  });

  it('reports what is here but not in Halo without deleting it', () => {
    const plan = planImport([], [existing({ haloId: 999 })]);
    assert.equal(plan.counts.missing, 1);
    // There is no delete bucket at all. A sync must never delete.
    assert.equal(plan.delete, undefined);
  });

  it('does not report archived clients as missing', () => {
    const plan = planImport([], [existing({ haloId: 999, status: 'archived' })]);
    assert.equal(plan.counts.missing, 0);
  });

  it('excludes the rest and counts them', () => {
    const plan = planImport([
      haloClient({ id: 1, toplevel_id: 482 }),
      haloClient({ id: 2, toplevel_id: 1 }),
      haloClient({ id: 3, toplevel_id: 157 }),
      haloClient({ id: 4, toplevel_id: 160 }),
    ], []);
    assert.equal(plan.counts.create, 1);
    assert.equal(plan.counts.excluded, 3);
  });

  it('handles the real shape of the problem: 1501 in, a handful out', () => {
    const everything = [];
    // Ten top levels, only three of which import.
    const topLevels = [482, 722, 152, 153, 156, 158, 160, 154, 1, 157];
    for (let i = 0; i < 1501; i += 1) {
      everything.push(haloClient({
        id: i + 1,
        name: `Client ${i + 1}`,
        toplevel_id: topLevels[i % topLevels.length],
        inactive: i % 7 === 0,
      }));
    }
    const plan = planImport(everything, []);
    assert.equal(plan.counts.fetched, 1501);
    // Two of ten top levels import, so roughly a fifth.
    assert.equal(plan.counts.create + plan.counts.excluded, 1501);
    assert.ok(plan.counts.create > 280 && plan.counts.create < 320, String(plan.counts.create));
    assert.ok(plan.counts.excluded > 1180);
  });

  it('survives rubbish in the payload', () => {
    const plan = planImport([haloClient(), null, { name: 'no id' }, undefined], []);
    assert.equal(plan.counts.create, 1);
    assert.equal(plan.counts.excluded, 3);
  });

  it('copes with no payload at all', () => {
    const plan = planImport(undefined, undefined);
    assert.equal(plan.counts.fetched, 0);
    assert.equal(plan.counts.create, 0);
  });
});

describe('excludedSummary', () => {
  it('groups reasons so a filter can be tuned without reading 1501 lines', () => {
    const plan = planImport([
      haloClient({ id: 1, toplevel_id: 1 }),
      haloClient({ id: 2, toplevel_id: 1 }),
      haloClient({ id: 3, toplevel_id: 157 }),
    ], []);
    const summary = excludedSummary(plan);
    assert.equal(summary[0].count, 2);
    assert.match(summary[0].reason, /top level 1/);
    assert.equal(summary.length, 2);
  });
});
