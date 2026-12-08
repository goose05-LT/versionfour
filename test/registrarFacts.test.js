// What the registrar says about a domain, and what is wrong with it.
//
// The tests that matter here are the ones about not knowing. Synergy
// returned 114 of 347 domains as a name and nothing else on 08/12/2026,
// and the whole value of this screen is that those 114 never render as
// domains whose auto renew is off.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REGISTRAR_DOMAIN_FIELDS,
  daysUntil,
  domainIssues,
  flagDomains,
  registrarFieldDefinitions,
  registrarImportedFields,
  worstSeverity,
} from '../src/domain/registrarFacts.js';

const TODAY = new Date('2026-12-08T04:00:00Z');

function domain(over = {}) {
  return {
    name: 'example.com.au',
    status: 'ok',
    expiresOn: '2027-06-01',
    autoRenew: true,
    idProtect: false,
    nameServers: ['ns1.nameserver.net.au', 'ns2.nameserver.net.au'],
    dnsConfigName: 'DNS Hosting',
    detailsMissing: false,
    ...over,
  };
}

// --- the fields --------------------------------------------------------------

test('every field has a fixed key, because a key is what a value is stored under', () => {
  const keys = REGISTRAR_DOMAIN_FIELDS.map((f) => f.key);
  assert.deepEqual(keys, [...new Set(keys)]);
  for (const key of keys) assert.match(key, /^[a-z][a-z0-9_]*$/);
});

test('definitions carry nothing the field store does not understand', () => {
  for (const definition of registrarFieldDefinitions()) {
    assert.deepEqual(Object.keys(definition).sort(), [
      'fieldType', 'help', 'key', 'label', 'options', 'position', 'required', 'section',
    ]);
    // A required field is a rule for the person filling the form in, not
    // a claim about what the registrar holds.
    assert.equal(definition.required, false);
  }
});

test('a full domain writes every fact, named back to the registrar', () => {
  const fields = registrarImportedFields(domain(), { fetchedAt: '2026-12-08T04:00:00.000Z' });
  assert.equal(fields.expires_on.value, '2027-06-01');
  assert.equal(fields.auto_renew.value, true);
  assert.equal(fields.id_protect.value, false);
  assert.equal(fields.registrar.value, 'Synergy Wholesale');
  assert.equal(fields.registrar_status.value, 'ok');
  assert.equal(fields.dns_configuration.value, 'DNS Hosting');
  assert.equal(fields.name_servers.value, 'ns1.nameserver.net.au\nns2.nameserver.net.au');
  for (const entry of Object.values(fields)) {
    assert.equal(entry.source, 'synergy');
    assert.equal(entry.fetchedAt, '2026-12-08T04:00:00.000Z');
    // The system of record is named on screen, so every entry has to
    // carry which field over there it came from.
    assert.ok(entry.sourceFieldId);
    // The vendor's field name alone. The screen says who the source is
    // beside it, so repeating it here read as "from Synergy Wholesale,
    // Synergy Wholesale, domain_expiry".
    assert.equal(entry.sourceLabel, entry.sourceFieldId);
  }
});

test('auto renew off is written as false, not left out', () => {
  const fields = registrarImportedFields(domain({ autoRenew: false }));
  assert.equal(fields.auto_renew.value, false);
  assert.equal(fields.auto_renew.raw, 'false');
});

test('a fact the registrar did not give is absent, never null', () => {
  const fields = registrarImportedFields(domain({
    autoRenew: null, idProtect: null, expiresOn: null, dnsConfigName: null, nameServers: [],
  }));
  assert.equal('auto_renew' in fields, false);
  assert.equal('id_protect' in fields, false);
  assert.equal('expires_on' in fields, false);
  assert.equal('dns_configuration' in fields, false);
  assert.equal('name_servers' in fields, false);
  // What it does know is still written.
  assert.equal(fields.registrar_status.value, 'ok');
});

test('a name-only row writes nothing but who the registrar is', () => {
  const fields = registrarImportedFields({ name: 'example.com', detailsMissing: true });
  assert.deepEqual(Object.keys(fields), ['registrar']);
});

test('a date the registrar sends in a shape we cannot read is carried, not guessed at', () => {
  const fields = registrarImportedFields(domain({ expiresOn: null, expiresOnRaw: '01/06/2027' }));
  assert.equal(fields.expires_on.value, null);
  assert.equal(fields.expires_on.raw, '01/06/2027');
  assert.ok(fields.expires_on.problem);
});

// --- the issues --------------------------------------------------------------

test('a healthy domain is not flagged at all', () => {
  assert.deepEqual(domainIssues(domain(), TODAY), []);
});

test('a domain that renews itself is not flagged for expiring soon', () => {
  // Fifteen of the sixteen domains expiring within sixty days on the
  // live account renew themselves. Flagging them would bury the one
  // that does not.
  const issues = domainIssues(domain({ expiresOn: '2026-12-12' }), TODAY);
  assert.deepEqual(issues, []);
});

test('auto renew off is the finding, and the date is the urgency', () => {
  const soon = domainIssues(domain({ autoRenew: false, expiresOn: '2027-01-15' }), TODAY);
  assert.equal(soon[0].key, 'auto-renew-off');
  assert.equal(soon[0].severity, 'bad');

  const later = domainIssues(domain({ autoRenew: false, expiresOn: '2028-01-15' }), TODAY);
  assert.equal(later[0].key, 'auto-renew-off');
  assert.equal(later[0].severity, 'warn');
});

test('auto renew unknown is never drawn as auto renew off', () => {
  const issues = domainIssues(domain({ autoRenew: null }), TODAY);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].key, 'auto-renew-unknown');
  assert.equal(issues[0].severity, 'warn');
  assert.match(issues[0].detail, /did not say/);
});

test('a name-only row gets one issue, not one per unknown fact', () => {
  const issues = domainIssues({ name: 'example.com', detailsMissing: true }, TODAY);
  assert.deepEqual(issues.map((i) => i.key), ['no-detail']);
});

test('redemption is flagged whatever auto renew says', () => {
  // bourkeexperience.com on the live account: expired 27/10/2026 and in
  // redemption. The renewal that was meant to happen did not.
  const issues = domainIssues(
    domain({ status: 'redemptionPeriod', expiresOn: '2026-10-27', autoRenew: true }),
    TODAY,
  );
  assert.equal(issues[0].key, 'redemption');
  assert.equal(issues[0].severity, 'bad');
});

test('registry punctuation does not hide bad news', () => {
  for (const status of ['REDEMPTION_PERIOD', 'Redemption Period', 'redemptionPeriod']) {
    const issues = domainIssues(domain({ status }), TODAY);
    assert.equal(issues[0].key, 'redemption', status);
  }
});

test('an expiry date in the past is flagged even when the status reads fine', () => {
  const issues = domainIssues(domain({ expiresOn: '2026-11-01' }), TODAY);
  assert.equal(issues[0].key, 'expired');
  assert.equal(issues[0].severity, 'bad');
});

test('a lapsed domain is not told off twice for the same thing', () => {
  const issues = domainIssues(
    domain({ status: 'redemptionPeriod', expiresOn: '2026-10-27' }),
    TODAY,
  );
  assert.deepEqual(issues.map((i) => i.key), ['redemption']);
});

test('worstSeverity reports the worst, not the first', () => {
  assert.equal(worstSeverity([{ severity: 'warn' }, { severity: 'bad' }]), 'bad');
  assert.equal(worstSeverity([{ severity: 'warn' }]), 'warn');
  assert.equal(worstSeverity([]), null);
});

test('flagDomains counts what it shows and sorts worst first', () => {
  const rows = [
    domain({ name: 'fine.com.au' }),
    domain({ name: 'unknown.com.au', autoRenew: null }),
    domain({ name: 'later.com.au', autoRenew: false, expiresOn: '2028-03-06' }),
    domain({ name: 'soon.com.au', autoRenew: false, expiresOn: '2027-01-02' }),
    { name: 'bare.com.au', detailsMissing: true },
  ];
  const { flagged, counts } = flagDomains(rows, TODAY);

  // Worst first, then soonest. unknown.com.au expires in 2027 and
  // later.com.au in 2028, so among the warnings the nearer date wins,
  // and the one with no date at all goes last.
  assert.deepEqual(flagged.map((r) => r.name),
    ['soon.com.au', 'unknown.com.au', 'later.com.au', 'bare.com.au']);
  assert.equal(counts.bad, 1);
  assert.equal(counts.warn, 3);
  assert.equal(counts.autoRenewOff, 2);
  assert.equal(counts.autoRenewUnknown, 1);
  assert.equal(counts.noDetail, 1);
  // The healthy one never appears.
  assert.equal(flagged.some((r) => r.name === 'fine.com.au'), false);
});

test('daysUntil is a day count, not a timezone argument', () => {
  assert.equal(daysUntil('2026-12-08', TODAY), 0);
  assert.equal(daysUntil('2026-12-10', TODAY), 2);
  assert.equal(daysUntil('2026-12-01', TODAY), -7);
  assert.equal(daysUntil(null, TODAY), null);
  assert.equal(daysUntil('not a date', TODAY), null);
});

// --- certificates ------------------------------------------------------------

test('a certificate writes its own facts, not a domain\'s', () => {
  const fields = registrarImportedFields({
    externalId: '12345',
    commonName: '*.bourkes.com.au',
    subject: 'bourkes.com.au',
    wildcard: true,
    status: 'ACTIVE',
    startsOn: '2026-03-01',
    expiresOn: '2027-03-01',
  }, { kind: 'ssl_certificate', fetchedAt: '2026-12-08T04:00:00.000Z' });

  assert.equal(fields.expires_on.value, '2027-03-01');
  assert.equal(fields.issued_on.value, '2026-03-01');
  assert.equal(fields.certificate_status.value, 'ACTIVE');
  assert.equal(fields.wildcard.value, true);
  assert.equal(fields.supplied_by.value, 'Synergy Wholesale');
  assert.equal(fields.supplier_reference.value, '12345');
  // Nothing from the domain set leaks in. A certificate has no
  // nameservers and no auto renew, and a blank field claiming otherwise
  // would read as missing documentation.
  assert.equal('auto_renew' in fields, false);
  assert.equal('name_servers' in fields, false);
  assert.equal('registrar' in fields, false);
});

test('a certificate that is not a wildcard says so, rather than saying nothing', () => {
  const fields = registrarImportedFields(
    { externalId: '1', commonName: 'mail.example.com', wildcard: false },
    { kind: 'ssl_certificate' },
  );
  assert.equal(fields.wildcard.value, false);
});

test('an unknown kind writes nothing rather than guessing a field set', () => {
  assert.deepEqual(registrarImportedFields({ name: 'x' }, { kind: 'firewall' }), {});
  assert.deepEqual(registrarFieldDefinitions('firewall'), []);
});

test('the two field sets agree about what a date is', () => {
  // Both carry expires_on, and both have to be a date, or the same
  // screen renders a day on one record and a string on another.
  const domain = registrarFieldDefinitions('domain').find((f) => f.key === 'expires_on');
  const cert = registrarFieldDefinitions('ssl_certificate').find((f) => f.key === 'expires_on');
  assert.equal(domain.fieldType, 'date');
  assert.equal(cert.fieldType, 'date');
});
