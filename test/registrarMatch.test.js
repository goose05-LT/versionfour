// Who a domain and a certificate belong to. Pure, so none of this needs a
// key, the IP whitelist, or Synergy to be up.
//
// These matter more than most tests in the repository, because getting one
// wrong does not break a screen. It puts one client's certificate on
// another client's page, where it reads as true and nobody can tell.

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import { matchRegistrar, parentKeys, ownerOf, indexDomainAssets, domainKey, planAdoption } from '../src/domain/registrarMatch.js';

const asset = (over = {}) => ({
  id: 'a1', name: 'example.com.au', clientId: 'c1', clientName: 'Example Pty Ltd', ...over,
});
const domain = (over = {}) => ({
  name: 'example.com.au', externalId: 'D1', status: 'Active', expiresOn: '2027-04-18', ...over,
});
const cert = (over = {}) => ({
  externalId: '90210', commonName: 'example.com.au', subject: 'example.com.au',
  wildcard: false, expiresOn: '2027-04-18', ...over,
});

describe('walking up a name', () => {
  test('gives every name it could belong to, most specific first', () => {
    assert.deepEqual(parentKeys('mail.fin.example.com.au'), [
      'mail.fin.example.com.au', 'fin.example.com.au', 'example.com.au', 'com.au',
    ]);
  });

  test('stops before a single label, which is never a domain', () => {
    assert.deepEqual(parentKeys('example.com'), ['example.com']);
    assert.deepEqual(parentKeys('localhost'), []);
    assert.deepEqual(parentKeys(''), []);
  });
});

describe('who owns a name', () => {
  test('one client, however many assets they documented it as', () => {
    // example.com.au and www.example.com.au normalise to the same key.
    // Two rows, one client, no doubt about whose it is.
    const { byKey } = indexDomainAssets([
      asset(), asset({ id: 'a2', name: 'www.example.com.au' }),
    ]);
    const owner = ownerOf(byKey, 'example.com.au');
    assert.equal(owner.client.clientId, 'c1');
    assert.equal(owner.assets.length, 2);
    assert.equal(owner.tie, null);
  });

  test('two clients is a tie and neither of them gets it', () => {
    // This should not happen and does. Picking the first would hide the
    // mistake behind a page that looks right.
    const { byKey } = indexDomainAssets([
      asset(), asset({ id: 'a2', clientId: 'c2', clientName: 'Someone Else' }),
    ]);
    const owner = ownerOf(byKey, 'example.com.au');
    assert.equal(owner.client, null);
    assert.equal(owner.tie.length, 2);
    assert.deepEqual(owner.tie.map((t) => t.clientName).sort(), ['Example Pty Ltd', 'Someone Else']);
  });

  test('a name nobody documented has no owner and no tie', () => {
    const { byKey } = indexDomainAssets([asset()]);
    assert.deepEqual(ownerOf(byKey, 'nobody.com.au'), { client: null, assets: [], tie: null });
  });

  test('an asset whose name is not a domain is reported, not indexed', () => {
    const { byKey, notADomainName } = indexDomainAssets([asset({ id: 'a9', name: 'Website' })]);
    assert.equal(byKey.size, 0);
    assert.deepEqual(notADomainName, [{ assetId: 'a9', name: 'Website' }]);
  });
});

describe('a Synergy domain against what we have documented', () => {
  test('finds its client', () => {
    const out = matchRegistrar({ assets: [asset()], domains: [domain()] });
    assert.equal(out.domains[0].clientId, 'c1');
    assert.equal(out.domains[0].clientName, 'Example Pty Ltd');
    assert.equal(out.counts.domainsMatched, 1);
  });

  test('one nobody has documented is the gap worth having', () => {
    // Synergy are renewing it and Lindentech are paying for it, and
    // nobody here has written down whose it is.
    const out = matchRegistrar({ assets: [], domains: [domain()] });
    assert.equal(out.domains[0].undocumented, true);
    assert.equal(out.domains[0].clientId, null);
    assert.equal(out.counts.domainsUndocumented, 1);
  });

  test('a tie is carried onto the row rather than resolved', () => {
    const out = matchRegistrar({
      assets: [asset(), asset({ id: 'a2', clientId: 'c2', clientName: 'Someone Else' })],
      domains: [domain()],
    });
    assert.equal(out.domains[0].clientId, null);
    assert.equal(out.domains[0].tie.length, 2);
    assert.equal(out.counts.domainsTied, 1);
    assert.equal(out.counts.domainsUndocumented, 0, 'documented twice is not undocumented');
  });

  test('one Synergy listed without any detail is not counted as a gap', () => {
    // Read from the real account on 08/12/2026: 114 of 347 domains came
    // back as a name and nothing else, no registry id, no status, no
    // expiry. A third of the account. Calling those undocumented would
    // bury the ones that genuinely are, and we do not know enough about
    // them to say either way.
    const out = matchRegistrar({
      assets: [],
      domains: [domain({ name: 'stub.com.au', detailsMissing: true }), domain({ name: 'real.com.au' })],
    });
    assert.equal(out.counts.domainsUndocumented, 1, 'the one we know something about');
    assert.equal(out.counts.domainsListedWithoutDetail, 1);
    assert.equal(out.counts.heldAtSynergy, 2, 'but both are still on the screen');
  });

  test('one without detail still finds its client, because the name is real', () => {
    const out = matchRegistrar({
      assets: [asset()],
      domains: [domain({ detailsMissing: true })],
    });
    assert.equal(out.domains[0].clientId, 'c1');
  });

  test('a name we cannot parse is named rather than dropped', () => {
    const out = matchRegistrar({ assets: [], domains: [domain({ name: 'rubbish' })] });
    assert.equal(out.domains.length, 1, 'still on the screen');
    assert.equal(out.domains[0].unreadableName, true);
    assert.equal(out.domains[0].undocumented, false, 'we cannot say that about a name we cannot read');
  });
});

describe('a certificate finding its client', () => {
  test('through the domain it is for', () => {
    const out = matchRegistrar({ assets: [asset()], domains: [domain()], certificates: [cert()] });
    assert.equal(out.certificates[0].clientId, 'c1');
    assert.equal(out.certificates[0].viaParentDomain, false);
    assert.equal(out.counts.certificatesMatched, 1);
  });

  test('a wildcard belongs to the domain under its star', () => {
    const out = matchRegistrar({
      assets: [asset()], domains: [domain()],
      certificates: [cert({ commonName: '*.example.com.au', subject: 'example.com.au', wildcard: true })],
    });
    assert.equal(out.certificates[0].clientId, 'c1');
  });

  test('one for a subdomain walks up, and says that it did', () => {
    const out = matchRegistrar({
      assets: [asset()], domains: [domain()],
      certificates: [cert({ commonName: 'mail.example.com.au', subject: 'mail.example.com.au' })],
    });
    assert.equal(out.certificates[0].clientId, 'c1');
    assert.equal(out.certificates[0].matchedDomainKey, 'example.com.au');
    assert.equal(out.certificates[0].viaParentDomain, true,
      'a person should be able to check the step we took');
  });

  test('the most specific documented domain wins', () => {
    // A client who documents fin.example.com.au separately gets the
    // certificate for mail.fin.example.com.au, not the parent.
    const out = matchRegistrar({
      assets: [
        asset(),
        asset({ id: 'a2', name: 'fin.example.com.au', clientId: 'c2', clientName: 'Finance Arm' }),
      ],
      domains: [domain()],
      certificates: [cert({ subject: 'mail.fin.example.com.au', commonName: 'mail.fin.example.com.au' })],
    });
    assert.equal(out.certificates[0].clientName, 'Finance Arm');
    assert.equal(out.certificates[0].matchedDomainKey, 'fin.example.com.au');
  });

  test('a tie on the domain is a tie on the certificate', () => {
    const out = matchRegistrar({
      assets: [asset(), asset({ id: 'a2', clientId: 'c2', clientName: 'Someone Else' })],
      domains: [domain()],
      certificates: [cert()],
    });
    assert.equal(out.certificates[0].clientId, null);
    assert.equal(out.certificates[0].tie.length, 2);
    assert.equal(out.certificates[0].needsMapping, true);
  });

  test('one whose domain nobody documented needs a person', () => {
    const out = matchRegistrar({ assets: [], domains: [domain()], certificates: [cert()] });
    assert.equal(out.certificates[0].needsMapping, true);
    assert.equal(out.certificates[0].clientId, null);
    assert.equal(out.certificates[0].heldBySynergyNotDocumented, true,
      'Synergy hold the domain, so this is a documentation gap not a stranger');
    assert.equal(out.counts.certificatesNeedingMapping, 1);
  });

  test('one for a domain nobody holds anywhere is a different kind of unknown', () => {
    // Usually the client registered it themselves. Separated from the
    // above because it is a different job to go and fix.
    const out = matchRegistrar({
      assets: [], domains: [],
      certificates: [cert({ subject: 'stranger.com.au', commonName: 'stranger.com.au' })],
    });
    assert.equal(out.certificates[0].heldBySynergyNotDocumented, false);
    assert.equal(out.certificates[0].needsMapping, true);
  });

  test('nothing about a client is invented from the certificate itself', () => {
    // The only thing a certificate carries that could name a client is
    // its common name. A match has to come through a domain or not at
    // all.
    const out = matchRegistrar({
      assets: [asset({ name: 'other.com.au' })],
      domains: [],
      certificates: [cert({ commonName: 'Example Pty Ltd', subject: 'example pty ltd' })],
    });
    assert.equal(out.certificates[0].clientId, null);
    assert.equal(out.certificates[0].unreadableSubject, true);
  });
});

describe('what the screen counts', () => {
  test('adds up over a mixed account', () => {
    const out = matchRegistrar({
      assets: [
        asset(),
        asset({ id: 'a2', name: 'two.com.au', clientId: 'c2', clientName: 'Two' }),
        asset({ id: 'a3', name: 'Website' }),
      ],
      domains: [domain(), domain({ name: 'two.com.au' }), domain({ name: 'orphan.com.au' })],
      certificates: [cert(), cert({ externalId: '2', subject: 'orphan.com.au', commonName: 'orphan.com.au' })],
    });
    assert.deepEqual(out.counts, {
      documented: 3,
      heldAtSynergy: 3,
      domainsMatched: 2,
      domainsUndocumented: 1,
      domainsTied: 0,
      domainsListedWithoutDetail: 0,
      certificates: 2,
      certificatesMatched: 1,
      certificatesNeedingMapping: 1,
      certificatesTied: 0,
      notADomainName: 1,
    });
  });

  test('nothing in is nothing out, not a crash', () => {
    const out = matchRegistrar();
    assert.deepEqual(out.domains, []);
    assert.deepEqual(out.certificates, []);
    assert.equal(out.counts.heldAtSynergy, 0);
  });
});

describe('the key a name is matched on', () => {
  test('is the same one EasyDMARC matching already uses', () => {
    // Deliberately the same function. Two different ideas of what
    // example.com.au means would put a domain on one screen and not the
    // other, and nobody would know which was right.
    assert.equal(domainKey('https://WWW.Example.com.au/path'), 'example.com.au');
    assert.equal(domainKey('Website'), null);
  });
});

describe('deciding which domains to write down', () => {
  const held = (rows) => new Map(rows.map((r) => [domainKey(r.name), r]));

  test('writes down one the registrar holds and nobody documented', () => {
    const { toCreate, skipped } = planAdoption({
      wanted: ['bourkes.com.au'],
      heldByKey: held([{ name: 'bourkes.com.au' }]),
      byKey: new Map(),
    });
    assert.equal(toCreate.length, 1);
    assert.equal(skipped.length, 0);
  });

  test('takes the name from the registrar and not from the request', () => {
    // Otherwise somebody can post any string and have an asset made
    // from it, and the asset is named something the registrar has never
    // heard of.
    const { toCreate } = planAdoption({
      wanted: ['bourkes.com.au'],
      heldByKey: held([{ name: 'Bourkes.COM.AU' }]),
      byKey: new Map(),
    });
    assert.equal(toCreate[0].name, 'Bourkes.COM.AU');
  });

  test('refuses one the registrar does not hold', () => {
    const { toCreate, skipped } = planAdoption({
      wanted: ['madeup.com.au'],
      heldByKey: held([{ name: 'bourkes.com.au' }]),
      byKey: new Map(),
    });
    assert.equal(toCreate.length, 0);
    assert.match(skipped[0].why, /does not hold/);
  });

  test('refuses one already documented, rather than duplicating it', () => {
    // A second asset for one name is exactly the tie that makes the
    // matcher refuse to say whose a certificate is. Creating one here
    // would break the thing this exists to feed.
    const { byKey } = indexDomainAssets([asset({ name: 'bourkes.com.au', clientName: 'Bourkes Real Estate' })]);
    const { toCreate, skipped } = planAdoption({
      wanted: ['bourkes.com.au'],
      heldByKey: held([{ name: 'bourkes.com.au' }]),
      byKey,
    });
    assert.equal(toCreate.length, 0);
    assert.match(skipped[0].why, /Bourkes Real Estate/, 'and says who has it');
  });

  test('says so plainly when the existing ones already disagree', () => {
    const { byKey } = indexDomainAssets([
      asset({ name: 'bourkes.com.au' }),
      asset({ id: 'a2', name: 'bourkes.com.au', clientId: 'c2', clientName: 'Someone Else' }),
    ]);
    const { skipped } = planAdoption({
      wanted: ['bourkes.com.au'],
      heldByKey: held([{ name: 'bourkes.com.au' }]),
      byKey,
    });
    assert.match(skipped[0].why, /more than one client/);
  });

  test('one the registrar listed without detail can still be written down', () => {
    // It is a real name on the account. Whether Synergy told us anything
    // else about it is a separate fact, carried through so the screen
    // can say it.
    const { toCreate } = planAdoption({
      wanted: ['bourkesprojects.com.au'],
      heldByKey: held([{ name: 'bourkesprojects.com.au', detailsMissing: true }]),
      byKey: new Map(),
    });
    assert.equal(toCreate.length, 1);
    assert.equal(toCreate[0].detailsMissing, true);
  });

  test('asking for the same one twice writes it once', () => {
    const { toCreate } = planAdoption({
      wanted: ['bourkes.com.au', 'bourkes.com.au'],
      heldByKey: held([{ name: 'bourkes.com.au' }]),
      byKey: new Map(),
    });
    assert.equal(toCreate.length, 1);
  });

  test('nothing asked for is nothing done', () => {
    assert.deepEqual(planAdoption(), { toCreate: [], skipped: [] });
  });
});
