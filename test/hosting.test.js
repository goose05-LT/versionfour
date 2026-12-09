// cPanel & WHM: the shaping, the zone parser and the match.
//
// Pure, so it runs without a server and without a token. That matters
// more here than usual. The zone parser decodes base64 out of a vendor
// payload, and a parser that is subtly wrong puts plausible-looking DNS
// in front of somebody at 2am who has no way to check it.

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import {
  asAccounts, asZones, asZoneRecords, asFlag, asMegabytes, asStartDate,
} from '../src/connectors/whm/whmConnector.js';
import { ALLOWED_FUNCTIONS, createWhmClient, hostFrom, WhmError } from '../src/connectors/whm/whmClient.js';
import {
  summariseZone, hostingFieldDefinitions, hostingImportedFields, matchHosting,
} from '../src/domain/hostingFacts.js';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

describe('what the client will and will not call', () => {
  test('the allow list holds reads and nothing else', () => {
    // The failure this prevents is not a bug, it is an incident. WHM
    // API 1 carries killdns, resetzone, suspendacct, passwd and
    // createacct on the same endpoint with the same token.
    for (const fn of ['killdns', 'resetzone', 'adddns', 'addzonerecord', 'removezonerecord',
      'editzonerecord', 'mass_edit_dns_zone', 'suspendacct', 'unsuspendacct', 'passwd',
      'createacct', 'removeacct', 'api_token_create']) {
      assert.ok(!ALLOWED_FUNCTIONS.includes(fn), `${fn} must never be callable`);
    }
    assert.deepEqual([...ALLOWED_FUNCTIONS].sort(),
      ['listaccts', 'listzones', 'parse_dns_zone', 'version']);
  });

  test('a function off the list is refused here, not sent and refused there', async () => {
    const client = createWhmClient({ host: 'server.example.com.au', user: 'root', apiToken: 'x' });
    await assert.rejects(
      () => client.read('killdns', { domain: 'example.com.au' }),
      (err) => err instanceof WhmError && err.status === 403,
    );
  });

  test('a host is taken out of whatever was pasted around it', () => {
    assert.equal(hostFrom('https://server.example.com.au:2087/scripts/listaccts'), 'server.example.com.au');
    assert.equal(hostFrom('  SERVER.Example.com.au  '), 'server.example.com.au');
    assert.equal(hostFrom('server.example.com.au:2087'), 'server.example.com.au');
    assert.equal(hostFrom(''), null);
    assert.equal(hostFrom(null), null);
  });

  test('a client with no token is refused before it reaches the network', () => {
    assert.throws(() => createWhmClient({ host: 'a.example.com', user: 'root' }),
      (err) => err instanceof WhmError && err.status === 503);
  });
});

describe('the account list', () => {
  const raw = [
    {
      domain: 'Example.com.au', user: 'example', ip: '103.0.113.11',
      email: 'support@lindentech.com.au', plan: 'r1_LT_Large', owner: 'reseller',
      unix_startdate: 1_700_000_000, suspended: 0, suspendreason: 'unpaid in 2019',
      diskused: '972M', disklimit: '2500M',
    },
    {
      domain: 'suspended.com.au', user: 'susp', suspended: 1,
      suspendreason: 'Account was suspended for non-payment',
      diskused: '1866M', disklimit: 'unlimited',
    },
  ];

  test('names come back lowercased and sorted', () => {
    const rows = asAccounts(raw);
    assert.deepEqual(rows.map((r) => r.domain), ['example.com.au', 'suspended.com.au']);
  });

  test('a stale suspend reason on a live account is not carried', () => {
    // WHM leaves the last reason in the field after a suspension is
    // lifted, so a perfectly healthy account reads as "unpaid in 2019"
    // if you believe the column. That is exactly the kind of sentence
    // this product must not put on a client's page.
    const [live, suspended] = asAccounts(raw);
    assert.equal(live.suspended, false);
    assert.equal(live.suspendReason, null);
    assert.equal(suspended.suspended, true);
    assert.match(suspended.suspendReason, /non-payment/);
  });

  test('unlimited is null and not nought', () => {
    const [, suspended] = asAccounts(raw);
    assert.equal(suspended.diskLimitMb, null);
    assert.equal(suspended.diskUsedMb, 1866);
  });

  test('disk figures come back in megabytes whatever unit they arrive in', () => {
    assert.equal(asMegabytes('972M'), 972);
    assert.equal(asMegabytes('2G'), 2048);
    assert.equal(asMegabytes('2048K'), 2);
    // Rounded rather than truncated: half a megabyte used is not nought used.
    assert.equal(asMegabytes('512K'), 1);
    assert.equal(asMegabytes('1024'), 1024);
    assert.equal(asMegabytes('unlimited'), null);
    assert.equal(asMegabytes(null), null);
  });

  test('flags survive every spelling WHM uses for them', () => {
    for (const yes of [1, '1', true, 'true', 'yes']) assert.equal(asFlag(yes), true, String(yes));
    for (const no of [0, '0', false, 'false', 'no']) assert.equal(asFlag(no), false, String(no));
    assert.equal(asFlag(null), null);
    assert.equal(asFlag('maybe'), null);
  });

  test('the epoch start date is preferred to the local string', () => {
    assert.equal(asStartDate({ unix_startdate: 1_700_000_000, startdate: '2016-07-25 14:07' }),
      new Date(1_700_000_000 * 1000).toISOString());
    assert.equal(asStartDate({ startdate: '2016-07-25 14:07' }), new Date('2016-07-25T14:07').toISOString());
    assert.equal(asStartDate({}), null);
  });

  test('a row with neither a domain nor a user is not an account', () => {
    assert.deepEqual(asAccounts([{ ip: '103.0.113.11' }]), []);
    assert.deepEqual(asAccounts(null), []);
  });
});

describe('the zone list', () => {
  test('duplicates and case are settled', () => {
    assert.deepEqual(
      asZones([{ domain: 'B.com' }, { domain: 'a.com' }, { domain: 'A.com' }]),
      ['a.com', 'b.com'],
    );
  });
});

describe('parsing a zone', () => {
  const payload = [
    { type: 'control', line_index: 0 },
    { type: 'comment', line_index: 1 },
    {
      type: 'record',
      line_index: 10,
      dname_b64: b64('example.com.au.'),
      record_type: 'A',
      ttl: 14400,
      data_b64: [b64('103.0.113.11')],
    },
    {
      type: 'record',
      line_index: 11,
      dname_b64: b64('example.com.au.'),
      record_type: 'MX',
      ttl: 14400,
      data_b64: [b64('10'), b64('mail.protection.outlook.com.')],
    },
    {
      type: 'record',
      line_index: 12,
      dname_b64: b64('www.example.com.au.'),
      record_type: 'CNAME',
      ttl: 14400,
      data_b64: [b64('example.com.au.')],
    },
  ];

  test('only records are records', () => {
    // Control statements and comments are the shape of the file, not
    // documentation. A $TTL line rendered as a DNS record would be
    // nonsense on a page somebody is trusting.
    const rows = asZoneRecords(payload);
    assert.equal(rows.length, 3);
    assert.deepEqual([...new Set(rows.map((r) => r.type))].sort(), ['A', 'CNAME', 'MX']);
  });

  test('names are decoded, lowercased and lose the trailing dot', () => {
    const [a] = asZoneRecords(payload);
    assert.equal(a.name, 'example.com.au');
    assert.equal(a.data, '103.0.113.11');
    assert.equal(a.ttl, 14400);
  });

  test('multi part data is joined in the order it arrived', () => {
    const mx = asZoneRecords(payload).find((r) => r.type === 'MX');
    assert.equal(mx.data, '10 mail.protection.outlook.com.');
  });

  test('a record that will not decode is dropped rather than guessed at', () => {
    const rows = asZoneRecords([
      { type: 'record', dname_b64: null, record_type: 'A', data_b64: [b64('1.2.3.4')] },
      { type: 'record', dname_b64: b64('a.example.com.'), record_type: null, data_b64: [] },
    ]);
    assert.deepEqual(rows, []);
  });
});

describe('summarising a zone', () => {
  const records = asZoneRecords([
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'A', ttl: 300, data_b64: [b64('103.0.113.11')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'A', ttl: 300, data_b64: [b64('103.0.113.12')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'MX', ttl: 300, data_b64: [b64('20'), b64('backup.example.net.')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'MX', ttl: 300, data_b64: [b64('10'), b64('primary.example.net.')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'NS', ttl: 300, data_b64: [b64('ns2.example.net.')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'NS', ttl: 300, data_b64: [b64('ns1.example.net.')] },
    { type: 'record', dname_b64: b64('mail.example.com.au.'), record_type: 'A', ttl: 300, data_b64: [b64('103.0.113.20')] },
  ]);

  test('round robin is a list rather than a value', () => {
    const z = summariseZone('example.com.au', records);
    assert.deepEqual(z.addresses, ['103.0.113.11', '103.0.113.12']);
  });

  test('mail is in priority order, not file order', () => {
    const z = summariseZone('example.com.au', records);
    assert.deepEqual(z.mail.map((m) => m.host), ['primary.example.net', 'backup.example.net']);
    assert.deepEqual(z.mail.map((m) => m.priority), [10, 20]);
  });

  test('a subdomain record is not the domain record', () => {
    const z = summariseZone('example.com.au', records);
    assert.ok(!z.addresses.includes('103.0.113.20'));
    assert.equal(z.records, 7);
  });

  test('nameservers come back sorted', () => {
    assert.deepEqual(summariseZone('example.com.au', records).nameServers,
      ['ns1.example.net', 'ns2.example.net']);
  });

  test('a zone with nothing in it is empty rather than broken', () => {
    const z = summariseZone('example.com.au', []);
    assert.deepEqual(z.addresses, []);
    assert.deepEqual(z.mail, []);
    assert.equal(z.records, 0);
  });
});

describe('the fields written onto a domain', () => {
  const host = 'server.example.com.au';
  const account = {
    domain: 'example.com.au', user: 'example', ip: '103.0.113.11',
    plan: 'r1_LT_Large', startedAt: '2023-10-22T00:36:00.000Z',
    suspended: false, suspendReason: null, diskUsedMb: 972, diskLimitMb: 2500,
  };
  const zone = summariseZone('example.com.au', asZoneRecords([
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'A', ttl: 300, data_b64: [b64('103.0.113.11')] },
    { type: 'record', dname_b64: b64('example.com.au.'), record_type: 'MX', ttl: 300, data_b64: [b64('10'), b64('mail.example.net.')] },
  ]));

  test('no registrar field is written', () => {
    // The overlay rule. Synergy owns expiry, auto renew, registrant and
    // the delegation; this source must not have an opinion about any of
    // them, or two sources start fighting over one record.
    const keys = hostingFieldDefinitions().map((f) => f.key);
    for (const theirs of ['domain_expiry', 'expires_on', 'auto_renew', 'registrar_status',
      'id_protect', 'name_servers', 'registrant']) {
      assert.ok(!keys.includes(theirs), `${theirs} belongs to the registrar`);
    }
  });

  test('email posture is left to EasyDMARC', () => {
    const keys = hostingFieldDefinitions().map((f) => f.key);
    for (const theirs of ['spf', 'dkim', 'dmarc', 'dmarc_policy']) {
      assert.ok(!keys.includes(theirs), `${theirs} belongs to EasyDMARC`);
    }
  });

  test('every value carries whm as its source', () => {
    const fields = hostingImportedFields({ host, account, zone });
    assert.ok(Object.keys(fields).length > 0);
    for (const [key, entry] of Object.entries(fields)) {
      assert.equal(entry.source, 'whm', key);
    }
  });

  test('a fact the server did not give is left out, not written as blank', () => {
    // Absent is not empty. A key present with a null value would erase
    // what an earlier, fuller read wrote.
    const fields = hostingImportedFields({ host, account: null, zone: null });
    assert.deepEqual(Object.keys(fields), []);
  });

  test('an account with no zone still writes its hosting facts', () => {
    const fields = hostingImportedFields({ host, account, zone: null });
    assert.equal(fields.cpanel_account.value, 'example');
    assert.equal(fields.dns_zone_on, undefined);
    assert.equal(fields.website_address, undefined);
  });

  test('a zone with no account still writes its DNS facts', () => {
    // A DNS-only package is exactly this, and it is the case most
    // likely to be forgotten about.
    const fields = hostingImportedFields({ host, account: null, zone });
    assert.equal(fields.dns_zone_on.value, host);
    assert.equal(fields.website_address.value, '103.0.113.11');
    assert.equal(fields.cpanel_account, undefined);
  });

  test('not suspended is a fact and is written', () => {
    const fields = hostingImportedFields({ host, account, zone });
    assert.equal(fields.hosting_suspended.value, false);
  });

  test('a fetched-at rides along when it is given', () => {
    const at = '2026-12-09T01:00:00.000Z';
    const fields = hostingImportedFields({ host, account, zone }, { fetchedAt: at });
    assert.equal(fields.cpanel_account.fetchedAt, at);
  });
});

describe('matching the server against what we have documented', () => {
  const assets = [
    { id: 'a1', name: 'example.com.au', clientId: 'c1', clientName: 'Example Pty Ltd' },
    { id: 'a2', name: 'shared.com.au', clientId: 'c1', clientName: 'Example Pty Ltd' },
    { id: 'a3', name: 'shared.com.au', clientId: 'c2', clientName: 'Someone Else' },
    { id: 'a4', name: 'dnsonly.com.au', clientId: 'c3', clientName: 'Third Client' },
  ];
  const accounts = asAccounts([
    { domain: 'example.com.au', user: 'example', suspended: 0 },
    { domain: 'www.sub.example.com.au', user: 'sub', suspended: 0 },
    { domain: 'shared.com.au', user: 'shared', suspended: 1, suspendreason: 'overdue' },
    { domain: 'nobodydocumented.com', user: 'nobody', suspended: 0 },
    { domain: 'server-temp', user: 'temp', suspended: 0 },
  ]);
  const zones = ['example.com.au', 'dnsonly.com.au', 'nobodydocumented.com'];
  const matched = matchHosting({ assets, accounts, zones, host: 'server.example.com.au' });

  test('an account finds the client that owns its domain', () => {
    const row = matched.accounts.find((r) => r.user === 'example');
    assert.equal(row.clientId, 'c1');
    assert.equal(row.undocumented, false);
  });

  test('a subdomain account walks up to the documented domain', () => {
    const row = matched.accounts.find((r) => r.user === 'sub');
    assert.equal(row.clientId, 'c1');
    assert.equal(row.matchedOn, 'example.com.au');
  });

  test('two clients claiming one name is a tie and nothing is claimed', () => {
    // Guessing here would file one client's hosting under another's
    // name, which is the one mistake this product must never make.
    const row = matched.accounts.find((r) => r.user === 'shared');
    assert.equal(row.clientId, null);
    assert.equal(row.tie.length, 2);
  });

  test('an account nobody documented is reported, not dropped', () => {
    const row = matched.accounts.find((r) => r.user === 'nobody');
    assert.equal(row.undocumented, true);
    assert.equal(row.clientId, null);
  });

  test('an account whose domain is not a domain name is still reported', () => {
    const row = matched.accounts.find((r) => r.user === 'temp');
    assert.equal(row.key, null);
    assert.equal(row.unreadableName, 'server-temp');
  });

  test('a zone with no account behind it is its own list', () => {
    assert.deepEqual(matched.zonesWithoutAccount.map((z) => z.domain), ['dnsonly.com.au']);
    assert.equal(matched.zonesWithoutAccount[0].clientId, 'c3');
  });

  test('the counts say what is joined and what is not', () => {
    assert.deepEqual(matched.counts, {
      accounts: 5,
      suspended: 1,
      joined: 2,
      // Two, not three. The tied account is documented twice over, which
      // is a different problem from nobody having written it down, and
      // counting it here would hide a real tie inside a vaguer number.
      undocumented: 2,
      ties: 1,
      zones: 3,
      zonesWithoutAccount: 1,
    });
  });

  test('an empty server is empty rather than an error', () => {
    const none = matchHosting({});
    assert.deepEqual(none.accounts, []);
    assert.equal(none.counts.accounts, 0);
  });
});
