import assert from 'node:assert/strict';
import test from 'node:test';

import { contactUrl, clientUrl, siteUrl, assetUrl } from '../src/domain/haloLinks.js';

const HALO = 'https://lindentech.halopsa.com';

test('a contact links to its own page in whoever is connected', () => {
  // Confirmed against a real Halo on 23/11/2026.
  assert.equal(contactUrl(HALO, 16872), `${HALO}/customer?userid=16872`);
  // Anybody's Halo, because the address comes from the connector rather
  // than from a constant in here.
  assert.equal(
    contactUrl('https://someoneelse.halopsa.com', 99),
    'https://someoneelse.halopsa.com/customer?userid=99',
  );
});

test('a trailing slash is not two slashes', () => {
  assert.equal(contactUrl(`${HALO}/`, 1), `${HALO}/customer?userid=1`);
  assert.equal(contactUrl(`${HALO}///`, 1), `${HALO}/customer?userid=1`);
});

test('a Halo on a path keeps the path', () => {
  assert.equal(
    contactUrl('https://host.example/halo', 5),
    'https://host.example/halo/customer?userid=5',
  );
});

test('no address and no halo id both mean no link', () => {
  // A contact typed by hand has no halo id, and a tenant with no Halo
  // connected has no address. No link beats a link that goes nowhere.
  assert.equal(contactUrl(HALO, null), null);
  assert.equal(contactUrl(HALO, undefined), null);
  assert.equal(contactUrl(HALO, 0), null);
  assert.equal(contactUrl(null, 16872), null);
  assert.equal(contactUrl('', 16872), null);
  assert.equal(contactUrl('   ', 16872), null);
});

test('only http and https ever reach a browser', () => {
  assert.equal(contactUrl('javascript:alert(1)', 1), null);
  assert.equal(contactUrl('file:///etc/passwd', 1), null);
  assert.equal(contactUrl('not a url', 1), null);
  assert.equal(contactUrl('http://halo.internal', 1), 'http://halo.internal/customer?userid=1');
});

test('a halo id that is not a number does not get into the url', () => {
  assert.equal(contactUrl(HALO, 'abc'), null);
  assert.equal(contactUrl(HALO, '-5'), null);
  // Only the number survives. Nothing after it reaches the query string,
  // so the id cannot carry anything of its own into the link.
  assert.equal(contactUrl(HALO, '12 OR 1=1'), `${HALO}/customer?userid=12`);
  assert.equal(contactUrl(HALO, '7&foo=bar'), `${HALO}/customer?userid=7`);
});

// --- the other three, from URLs Glyn pasted on 23/11/2026 --------------------

test('a client, exactly as Halo writes it', () => {
  // Including the ?& which Halo's own address bar produces. Equivalent to
  // ?, and the one with evidence behind it is the one that was pasted.
  assert.equal(clientUrl(HALO, 84), `${HALO}/customers?&clientid=84`);
  // customers plural here, customer singular for a contact. That is Halo.
  assert.ok(clientUrl(HALO, 84).includes('/customers?'));
  assert.ok(contactUrl(HALO, 1).includes('/customer?'));
});

test('a site carries its client as well as itself', () => {
  assert.equal(
    siteUrl(HALO, 84, 375),
    `${HALO}/customers?&clientid=84&mainview=client&inactive=false&hideinternal=false&siteid=375`,
  );
});

test('a site with no client id is not half a link', () => {
  assert.equal(siteUrl(HALO, null, 375), null);
  assert.equal(siteUrl(HALO, 84, null), null);
});

test('an asset is the record, without the tree somebody clicked through', () => {
  // The pasted URL carried selid, sellevel and selparentid, which are
  // where the user had navigated to rather than what the asset is, and
  // VersionFour does not hold them.
  assert.equal(assetUrl(HALO, 1691), `${HALO}/assets?id=1691`);
});

test('all four refuse the same rubbish in the same way', () => {
  for (const build of [
    (b, i) => contactUrl(b, i),
    (b, i) => clientUrl(b, i),
    (b, i) => siteUrl(b, 1, i),
    (b, i) => assetUrl(b, i),
  ]) {
    assert.equal(build('javascript:alert(1)', 1), null);
    assert.equal(build(HALO, null), null);
    assert.equal(build(HALO, 'abc'), null);
    assert.equal(build('', 1), null);
  }
});
