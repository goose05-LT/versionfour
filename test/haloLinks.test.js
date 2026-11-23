import assert from 'node:assert/strict';
import test from 'node:test';

import { contactUrl } from '../src/domain/haloLinks.js';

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
