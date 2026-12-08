import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import {
  asDomains, asCertificates, asCategories, certificateSubject, certificateIsLive, certificateStage,
  toIsoDate, readFlag,
} from '../src/connectors/synergy/synergyConnector.js';
import { readStatus, LOGIN_FAILED_HELP } from '../src/connectors/synergy/synergyClient.js';

// Shapes taken from Synergy's WSDL, read 08/12/2026. Pure, so none of this
// needs a key, the IP whitelist, or Synergy to be up.

const domainRow = (over = {}) => ({
  domainName: 'example.com.au',
  domainRoid: 'D123456-AU',
  domain_status: 'Active',
  transfer_status: 'Completed',
  domain_expiry: '2027-04-18 09:00:00',
  autoRenew: 1,
  idProtect: '0',
  nameServers: ['ns1.synergywholesale.com', 'ns2.synergywholesale.com'],
  dnsConfigName: 'Synergy DNS',
  registryID: 'R1',
  icannStatus: '',
  categories: [{ id: '4', name: 'Bourkes Real Estate', note: '' }],
  ...over,
});

const certRow = (over = {}) => ({
  certID: '90210',
  productID: '12',
  commonName: 'mail.example.com.au',
  status: 'Active',
  startDate: '2026-04-18',
  expireDate: '2027-04-18',
  orderDate: '2026-04-17',
  newCertID: '',
  ...over,
});

describe('a Synergy domain', () => {
  test('comes back with the fields a documentation screen needs', () => {
    const [row] = asDomains([domainRow()]);
    assert.equal(row.name, 'example.com.au');
    assert.equal(row.externalId, 'D123456-AU');
    assert.equal(row.status, 'Active');
    assert.equal(row.expiresOn, '2027-04-18');
    assert.equal(row.autoRenew, true);
    assert.equal(row.idProtect, false);
    assert.deepEqual(row.nameServers, ['ns1.synergywholesale.com', 'ns2.synergywholesale.com']);
  });

  test('the name is lowercased and a trailing dot dropped, so it can be joined on', () => {
    const [row] = asDomains([domainRow({ domainName: 'Example.COM.AU.' })]);
    assert.equal(row.name, 'example.com.au');
  });

  test('a domain with no name at all is dropped rather than carried as a blank', () => {
    assert.deepEqual(asDomains([domainRow({ domainName: '' })]), []);
  });

  test('categories survive, because they are the only client-shaped thing Synergy has', () => {
    const [row] = asDomains([domainRow()]);
    assert.deepEqual(row.categories, [{ id: '4', name: 'Bourkes Real Estate', note: null }]);
  });

  test('a single value where an array was expected is still an array', () => {
    // SOAP arrays of one arrive unwrapped often enough that this is the
    // bug, not the edge case.
    const [row] = asDomains([domainRow({ nameServers: 'ns1.example.com', categories: { id: '1', name: 'A' } })]);
    assert.deepEqual(row.nameServers, ['ns1.example.com']);
    assert.equal(row.categories.length, 1);
  });

  test('one row rather than a list of rows is read too', () => {
    assert.equal(asDomains(domainRow()).length, 1);
    assert.deepEqual(asDomains(), []);
    assert.deepEqual(asDomains(null), []);
  });
});

describe('a date we are not sure of', () => {
  test('ISO-ish dates are read', () => {
    assert.equal(toIsoDate('2027-04-18'), '2027-04-18');
    assert.equal(toIsoDate('2027-04-18 09:00:00'), '2027-04-18');
    assert.equal(toIsoDate('2027-04-18T09:00:00Z'), '2027-04-18');
  });

  test('a day-first or month-first date is refused rather than guessed', () => {
    // 03/04/2027 is the third of April or the fourth of March depending on
    // who wrote it, and a renewal date wrong by nine months is worse than
    // one that is missing, because somebody will plan around it.
    assert.equal(toIsoDate('03/04/2027'), null);
    assert.equal(toIsoDate('18-04-2027'), null);
    assert.equal(toIsoDate('18 April 2027'), null);
  });

  test('nonsense inside an ISO shape is still refused', () => {
    assert.equal(toIsoDate('2027-13-01'), null);
    assert.equal(toIsoDate('2027-00-10'), null);
    assert.equal(toIsoDate('2027-04-00'), null);
  });

  test('what Synergy actually said is kept beside the parsed date', () => {
    const [row] = asDomains([domainRow({ domain_expiry: '18/04/2027' })]);
    assert.equal(row.expiresOn, null, 'absent is not empty: the screen says we could not read it');
    assert.equal(row.expiresOnRaw, '18/04/2027', 'and shows what it actually said');
  });

  test('nothing is null, not today', () => {
    assert.equal(toIsoDate(null), null);
    assert.equal(toIsoDate(''), null);
    assert.equal(toIsoDate(undefined), null);
  });
});

describe('a flag we cannot read', () => {
  test('both shapes Synergy use are understood', () => {
    assert.equal(readFlag(1), true);
    assert.equal(readFlag('0'), false);
    assert.equal(readFlag('Enabled'), true);
    assert.equal(readFlag('no'), false);
  });

  test('a word nobody expected is null, never false', () => {
    // "We do not know whether this domain renews itself" is not "it does
    // not renew itself", and only one of those gets somebody out of bed.
    assert.equal(readFlag('pending'), null);
    assert.equal(readFlag(''), null);
    assert.equal(readFlag(null), null);
  });
});

describe('a Synergy certificate', () => {
  test('comes back with its dates and its subject', () => {
    const [row] = asCertificates([certRow()]);
    assert.equal(row.externalId, '90210');
    assert.equal(row.commonName, 'mail.example.com.au');
    assert.equal(row.subject, 'mail.example.com.au');
    assert.equal(row.wildcard, false);
    assert.equal(row.expiresOn, '2027-04-18');
  });

  test('a wildcard keeps its star in the name and loses it in the subject', () => {
    // The star is how a person recognises the certificate, and its absence
    // is how the certificate finds the domain it belongs to.
    const [row] = asCertificates([certRow({ commonName: '*.example.com.au' })]);
    assert.equal(row.commonName, '*.example.com.au');
    assert.equal(row.subject, 'example.com.au');
    assert.equal(row.wildcard, true);
  });

  test('the certificate body is not carried', () => {
    // SSL_listAllCerts returns csr, cer and p7b. They are public material,
    // not keys, but a documentation platform has no use for a PEM blob and
    // every reason not to hold one it will never show.
    const [row] = asCertificates([certRow({ cer: 'BEGIN CERTIFICATE', csr: 'x', p7b: 'y' })]);
    assert.equal(row.cer, undefined);
    assert.equal(row.csr, undefined);
    assert.equal(row.p7b, undefined);
  });

  test('a certificate with no id is dropped', () => {
    assert.deepEqual(asCertificates([certRow({ certID: '' })]), []);
  });
});

describe('whether a certificate is actually in force', () => {
  const today = new Date('2026-12-08T00:00:00Z');

  test('a current one is live', () => {
    const [row] = asCertificates([certRow()]);
    assert.equal(certificateIsLive(row, today), true);
  });

  test('one that has been reissued into another is not', () => {
    // The same trap as Halo calling an ended agreement active. A replaced
    // certificate still reads as issued, and counting it puts three
    // certificates on one host.
    const [row] = asCertificates([certRow({ newCertID: '90999' })]);
    assert.equal(certificateIsLive(row, today), false);
  });

  test('one that expired yesterday is not, whatever its status says', () => {
    const [row] = asCertificates([certRow({ expireDate: '2026-12-07', status: 'Active' })]);
    assert.equal(certificateIsLive(row, today), false);
  });

  test('one expiring today still is', () => {
    const [row] = asCertificates([certRow({ expireDate: '2026-12-08' })]);
    assert.equal(certificateIsLive(row, today), true);
  });

  test('a cancelled or revoked one is not', () => {
    for (const status of ['Cancelled', 'revoked', 'EXPIRED', 'Rejected']) {
      const [row] = asCertificates([certRow({ status })]);
      assert.equal(certificateIsLive(row, today), false, status);
    }
  });

  test('a refunded one is not, which the first guess at this list missed', () => {
    // Read from Lindentech's own account on 08/12/2026. The status words
    // Synergy actually return are ACTIVE, PENDING and REFUNDED, and the
    // list written from the WSDL had neither of the last two in it, so
    // five certificates that are not in force were counted as though
    // they were. Bought and unbought: it will never exist.
    const [row] = asCertificates([certRow({ status: 'REFUNDED', expireDate: '' })]);
    assert.equal(certificateIsLive(row, today), false);
    assert.equal(certificateStage(row, today), 'gone');
  });

  test('a pending one is not either, and is not the same kind of not', () => {
    // Ordered and not issued yet. Somebody is waiting on it, which is a
    // thing a screen should say, so it is kept apart from "gone" rather
    // than flattened into "not live".
    const [row] = asCertificates([certRow({ status: 'PENDING', expireDate: '' })]);
    assert.equal(certificateIsLive(row, today), false);
    assert.equal(certificateStage(row, today), 'pending');
  });

  test('the four stages are told apart', () => {
    const stage = (over) => certificateStage(asCertificates([certRow(over)])[0], today);
    assert.equal(stage({}), 'live');
    assert.equal(stage({ newCertID: '999' }), 'replaced');
    assert.equal(stage({ expireDate: '2026-12-07' }), 'expired');
    assert.equal(stage({ status: 'REVOKED' }), 'gone');
  });

  test('replaced beats everything, because that is why it looks issued', () => {
    assert.equal(certificateStage(
      asCertificates([certRow({ newCertID: '999', status: 'ACTIVE' })])[0], today,
    ), 'replaced');
  });

  test('an unreadable expiry does not make a certificate dead', () => {
    // We could not read the date. That is not evidence it has expired, and
    // hiding a live certificate is the worse of the two mistakes.
    const [row] = asCertificates([certRow({ expireDate: '18/04/2027' })]);
    assert.equal(certificateIsLive(row, today), true);
  });
});

describe('whether Synergy said yes', () => {
  test('OK is yes, and so is a 200 status code', () => {
    assert.equal(readStatus({ status: 'OK' }).ok, true);
    assert.equal(readStatus({ statusCode: 200, reason: 'Success' }).ok, true);
  });

  test('anything else is no, and carries what they said', () => {
    const out = readStatus({ status: 'ERR', errorMessage: 'Invalid API key' });
    assert.equal(out.ok, false);
    assert.equal(out.message, 'Invalid API key');
  });

  test('a real refusal, exactly as Synergy sent it', () => {
    // Probed from a whitelisted address on 08/12/2026 with a deliberately
    // invalid key. Synergy answered HTTP 200 with an ordinary typed
    // response, not an HTTP error, which is why nothing above this may
    // decide success from the status code of the request.
    const out = readStatus({
      statusCode: 2001,
      reason: 'Unable to login successfully',
      status: 'ERR_LOGIN_FAILED',
      errorMessage: 'Unable to login successfully',
    });
    assert.equal(out.ok, false);
    assert.equal(out.message, 'Unable to login successfully');
  });

  test('the advice for a refusal names the whitelist as well as the key', () => {
    // Synergy report a wrong key, a wrong reseller ID and an address that
    // is not whitelisted all the same way, so advice that mentions only
    // the key sends somebody to check the one thing that was right.
    assert.match(LOGIN_FAILED_HELP, /whitelist/i);
    assert.match(LOGIN_FAILED_HELP, /reseller ID/i);
    assert.match(LOGIN_FAILED_HELP, /API key/i);
  });

  test('a response with no status at all is not invented into a failure', () => {
    // Some operations simply do not carry one. Deciding they failed would
    // take a working screen down for no reason.
    assert.equal(readStatus({ balance: '120.00' }).ok, true);
    assert.equal(readStatus({}).ok, true);
  });
});

describe('categories', () => {
  test('are read, with a blank note becoming nothing', () => {
    assert.deepEqual(
      asCategories([{ id: '1', name: 'Managed', note: '' }]),
      [{ id: '1', name: 'Managed', note: null }],
    );
  });

  test('an entry with neither an id nor a name is dropped', () => {
    assert.deepEqual(asCategories([{ note: 'orphan' }]), []);
  });

  test('nothing in is nothing out', () => {
    assert.deepEqual(asCategories(), []);
    assert.deepEqual(asCategories(null), []);
  });
});

describe('a certificate subject', () => {
  test('is lowercased and loses a trailing dot', () => {
    assert.deepEqual(certificateSubject('MAIL.Example.COM.'), {
      subject: 'mail.example.com', wildcard: false,
    });
  });

  test('is null when there is no common name', () => {
    assert.deepEqual(certificateSubject(''), { subject: null, wildcard: false });
    assert.deepEqual(certificateSubject(null), { subject: null, wildcard: false });
  });
});
