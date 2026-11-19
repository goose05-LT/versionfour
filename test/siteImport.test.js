import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  changesBetween,
  formatAddress,
  normaliseAddress,
  normaliseHaloSite,
  planSiteImport,
  siteIdsNeedingDetail,
  statusFor,
} from '../src/domain/siteImport.js';

// Shaped like GET /Site, field names read from the live tenant.
function siteList(overrides = {}) {
  return {
    id: 500,
    name: 'Head Office',
    client_id: 1026,
    client_name: 'Example Pty Ltd',
    clientsite_name: 'Example Pty Ltd/Head Office',
    inactive: false,
    sla_id: 11,
    phonenumber: '08 9000 0000',
    colour: '#ffffff',
    timezone: 'W. Australia Standard Time',
    stopped: 0,
    isstocklocation: false,
    isinvoicesite: true,
    ...overrides,
  };
}

// Shaped like GET /Site/{id}, which carries 76 fields rather than 24.
function siteDetail(overrides = {}) {
  return {
    ...siteList(),
    delivery_address: {
      id: 68,
      line1: '8 Phillimore Street',
      line2: 'Fremantle',
      line3: 'Fremantle',
      line4: 'Western Australia',
      postcode: '6160',
      primary: true,
    },
    ninjarmmid: 'ninja-412',
    itglue_id: 'IG-99',
    azuretenantid: '',
    emaildomain: 'example.com.au',
    accountsid: 'E-1234',
    ...overrides,
  };
}

const clientsByHaloId = new Map([[1026, { id: 'uuid-client-1', name: 'Example Pty Ltd' }]]);

describe('normaliseAddress', () => {
  it('keeps the lines Halo gives, in order, without renaming them', () => {
    // Line 2 looks like a suburb and line 4 like a state, but Halo does not
    // label them, so guessing would be inventing.
    const address = normaliseAddress(siteDetail().delivery_address);
    assert.deepEqual(address.lines, ['8 Phillimore Street', 'Fremantle', 'Fremantle', 'Western Australia']);
    assert.equal(address.postcode, '6160');
  });

  it('drops blank lines rather than keeping holes', () => {
    const address = normaliseAddress({ line1: 'Unit 1', line2: '', line3: '   ', line4: 'WA', postcode: '6000' });
    assert.deepEqual(address.lines, ['Unit 1', 'WA']);
  });

  it('returns an empty object when there is no address at all', () => {
    assert.deepEqual(normaliseAddress(null), {});
    assert.deepEqual(normaliseAddress({}), {});
    assert.deepEqual(normaliseAddress({ line1: '', postcode: '' }), {});
  });

  it('formats for a screen, and says nothing when there is nothing', () => {
    assert.equal(formatAddress(normaliseAddress(siteDetail().delivery_address)),
      '8 Phillimore Street, Fremantle, Fremantle, Western Australia 6160');
    assert.equal(formatAddress({}), null);
    assert.equal(formatAddress(null), null);
  });
});

describe('normaliseHaloSite', () => {
  it('reads what the list view carries', () => {
    const site = normaliseHaloSite(siteList());
    assert.equal(site.haloId, 500);
    assert.equal(site.haloClientId, 1026);
    assert.equal(site.name, 'Head Office');
    assert.equal(site.timezone, 'W. Australia Standard Time');
    assert.equal(site.hasDetail, false);
  });

  it('has no address from the list view alone, and says so', () => {
    const site = normaliseHaloSite(siteList());
    assert.deepEqual(site.address, {});
    assert.equal(site.hasDetail, false);
  });

  it('picks up the address and external ids from the detail view', () => {
    const site = normaliseHaloSite(siteList(), siteDetail());
    assert.equal(site.hasDetail, true);
    assert.equal(site.ninjaId, 'ninja-412');
    assert.equal(site.itglueId, 'IG-99');
    assert.equal(formatAddress(site.address), '8 Phillimore Street, Fremantle, Fremantle, Western Australia 6160');
  });

  it('treats an empty external id as absent rather than as an empty string', () => {
    const site = normaliseHaloSite(siteList(), siteDetail({ azuretenantid: '', datto_id: 0 }));
    assert.equal(site.azureTenantId, null);
    assert.equal(site.body.externalIds.datto, null);
  });

  it('falls back to the invoice address when there is no delivery address', () => {
    const detail = siteDetail();
    delete detail.delivery_address;
    detail.invoice_address = { line1: 'PO Box 7', postcode: '6000' };
    assert.equal(formatAddress(normaliseHaloSite(siteList(), detail).address), 'PO Box 7 6000');
  });

  it('refuses a record with no id', () => {
    assert.equal(normaliseHaloSite({ name: 'No id' }), null);
    assert.equal(normaliseHaloSite(null), null);
  });

  it('marks an inactive site inactive rather than dropping it', () => {
    assert.equal(statusFor(normaliseHaloSite(siteList({ inactive: true }))), 'inactive');
  });
});

describe('planSiteImport', () => {
  const details = new Map([[500, siteDetail()]]);

  it('creates a site whose client is imported', () => {
    const plan = planSiteImport([siteList()], [], clientsByHaloId, details);
    assert.equal(plan.counts.create, 1);
    assert.equal(plan.create[0].site.clientId, 'uuid-client-1');
  });

  it('leaves out a site whose client is not imported, and says why', () => {
    const plan = planSiteImport([siteList({ client_id: 9999 })], [], clientsByHaloId, details);
    assert.equal(plan.counts.create, 0);
    assert.equal(plan.counts.excluded, 1);
    assert.match(plan.excluded[0].reason, /its client is not imported/);
  });

  it('does nothing when nothing changed', () => {
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), status: 'active' }];
    const plan = planSiteImport([siteList()], existing, clientsByHaloId, details);
    assert.equal(plan.counts.unchanged, 1);
  });

  it('never reports the address as cleared when the detail was not fetched', () => {
    // The dangerous case: a run that skips the detail call must not look
    // like every site just lost its address.
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), status: 'active' }];
    const plan = planSiteImport([siteList()], existing, clientsByHaloId, new Map());
    assert.equal(plan.counts.unchanged, 1);
    assert.equal(plan.counts.update, 0);
  });

  it('reports a real address change when the detail was fetched', () => {
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), status: 'active' }];
    const moved = new Map([[500, siteDetail({
      delivery_address: { line1: '1 New Road', line4: 'Western Australia', postcode: '6000' },
    })]]);
    const plan = planSiteImport([siteList()], existing, clientsByHaloId, moved);
    assert.equal(plan.counts.update, 1);
    const change = plan.update[0].changes.find((c) => c.field === 'address');
    assert.match(change.after, /1 New Road/);
  });

  it('moves a site to inactive when Halo does', () => {
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), status: 'active' }];
    const plan = planSiteImport([siteList({ inactive: true })], existing, clientsByHaloId, details);
    assert.equal(plan.update[0].status, 'inactive');
  });

  it('never touches an archived site', () => {
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), status: 'archived' }];
    const plan = planSiteImport([siteList({ name: 'Renamed' })], existing, clientsByHaloId, details);
    assert.equal(plan.counts.update, 0);
    assert.equal(plan.counts.blocked, 1);
  });

  it('reports a site that is gone, and never deletes it', () => {
    const existing = [{ ...normaliseHaloSite(siteList(), siteDetail()), haloId: 777, status: 'active' }];
    const plan = planSiteImport([], existing, clientsByHaloId, details);
    assert.equal(plan.counts.missing, 1);
    assert.equal(plan.delete, undefined);
  });

  it('copes with nothing at all', () => {
    const plan = planSiteImport(undefined, undefined, undefined, undefined);
    assert.equal(plan.counts.fetched, 0);
    assert.equal(plan.counts.create, 0);
  });
});

describe('siteIdsNeedingDetail', () => {
  it('asks for detail only on the sites being kept', () => {
    const sites = [
      siteList({ id: 1, client_id: 1026 }),
      siteList({ id: 2, client_id: 9999 }),
      siteList({ id: 3, client_id: 1026 }),
    ];
    assert.deepEqual(siteIdsNeedingDetail(sites, clientsByHaloId), [1, 3]);
  });

  it('asks for nothing when no client is imported', () => {
    assert.deepEqual(siteIdsNeedingDetail([siteList()], new Map()), []);
  });
});

describe('changesBetween', () => {
  it('names the field, before and after', () => {
    const before = { ...normaliseHaloSite(siteList(), siteDetail()), status: 'active' };
    const after = normaliseHaloSite(siteList({ name: 'Branch' }), siteDetail());
    const changes = changesBetween(before, after);
    assert.deepEqual(changes.find((c) => c.field === 'name'),
      { field: 'name', before: 'Head Office', after: 'Branch' });
  });

  it('reports a newly populated ninja id, which phase 3 depends on', () => {
    const before = { ...normaliseHaloSite(siteList(), siteDetail({ ninjarmmid: '' })), status: 'active' };
    const after = normaliseHaloSite(siteList(), siteDetail({ ninjarmmid: 'ninja-9' }));
    assert.ok(changesBetween(before, after).some((c) => c.field === 'ninjaId' && c.after === 'ninja-9'));
  });
});
