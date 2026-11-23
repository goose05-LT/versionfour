import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_FILTER,
  normaliseFilter,
  normaliseContact,
  normaliseContacts,
  excludedBy,
  planContactImport,
  changedFields,
  describeImport,
  isAddress,
  looksAutomated,
} from '../src/domain/contactImport.js';

// The shape of a real /Users row, checked against Halo on 23/11/2026.
const RAW = {
  id: 1724,
  name: 'Jacquie Francis',
  site_id: 51.0,
  site_id_int: 51,
  client_id: 43,
  firstname: 'Jacquie',
  surname: 'Francis',
  title: 'Sales Admin',
  emailaddress: 'Sales.Admin@bourkes.com.au',
  phonenumber: '0864369608',
  phonenumber_preferred: '0894742000',
  mobilenumber: '0409 060 604',
  inactive: false,
  isimportantcontact: true,
  isserviceaccount: false,
  is_prospect: false,
  linked_agent_id: 0,
  azureoid: 'cb35d595-6dce-4bb3-bd7d-44a30b37c136',
};

const contact = (over = {}) => normaliseContact({ ...RAW, ...over });

test('a contact is shaped down, and the address is lowered for matching', () => {
  const c = normaliseContact(RAW);
  assert.equal(c.haloId, 1724);
  assert.equal(c.email, 'sales.admin@bourkes.com.au');
  assert.equal(c.jobTitle, 'Sales Admin');
  assert.equal(c.entraOid, 'cb35d595-6dce-4bb3-bd7d-44a30b37c136');
  assert.equal(c.isKeyContact, true);
  // Halo returns the site id as a float. That is Halo, not a mistake.
  assert.equal(c.haloSiteId, 51);
  assert.equal(c.linkedAgentId, null);
});

test('the preferred number is not the one somebody rings', () => {
  // Halo's phonenumber_preferred on this record is the site switchboard.
  // The contact's own number is the useful one.
  assert.equal(contact().phone, '0864369608');
  assert.equal(contact({ phonenumber: '' }).phone, '0894742000');
});

test('either of Halo\'s two important flags counts', () => {
  assert.equal(contact({ isimportantcontact: false, isimportantcontact2: true }).isKeyContact, true);
  assert.equal(contact({ isimportantcontact: false }).isKeyContact, false);
});

test('a row with no id or no name is not a contact', () => {
  assert.equal(normaliseContact({ name: 'No id' }), null);
  assert.equal(normaliseContacts([{ id: 1 }, RAW, RAW]).length, 1);
});

test('the default filter leaves out the three quarters nobody wants', () => {
  assert.equal(excludedBy(contact(), DEFAULT_FILTER), null);
  assert.equal(excludedBy(contact({ inactive: true }), DEFAULT_FILTER), 'inactive');
  assert.equal(excludedBy(contact({ isserviceaccount: true }), DEFAULT_FILTER), 'serviceAccount');
  assert.equal(excludedBy(contact({ is_prospect: true }), DEFAULT_FILTER), 'prospect');
  // 44% of Halo's contacts have no address, and a name you cannot reach is
  // not a contact.
  assert.equal(excludedBy(contact({ emailaddress: '' }), DEFAULT_FILTER), 'noEmail');
});

test('each switch can be turned off, and a prospect never comes in', () => {
  assert.equal(excludedBy(contact({ inactive: true }), { includeInactive: true }), null);
  assert.equal(excludedBy(contact({ isserviceaccount: true }), { includeServiceAccounts: true }), null);
  assert.equal(excludedBy(contact({ emailaddress: '' }), { requireEmail: false }), null);
  // A prospect is not a switch: they are not a customer.
  assert.equal(
    excludedBy(contact({ is_prospect: true }), { includeInactive: true, includeServiceAccounts: true, requireEmail: false }),
    'prospect',
  );
});

test('important only is for the client with three hundred contacts', () => {
  assert.equal(excludedBy(contact({ isimportantcontact: false }), { importantOnly: true }), 'notImportant');
  assert.equal(excludedBy(contact(), { importantOnly: true }), null);
});

test('what was left out is counted exactly and sampled, never just sampled', () => {
  const many = [];
  for (let i = 0; i < 12; i += 1) {
    many.push(normaliseContact({ ...RAW, id: 500 + i, name: `Gone ${i}`, inactive: true }));
  }
  const plan = planContactImport([...many, contact()], [], DEFAULT_FILTER);
  assert.equal(plan.counts.excluded, 12);
  assert.equal(plan.excluded[0].count, 12);
  assert.equal(plan.excluded[0].sample.length, 5);
  assert.match(plan.excluded[0].text, /has left/);
  assert.equal(plan.counts.create, 1);
});

test('a contact already here and unchanged is not an update', () => {
  const existing = [{
    id: 'row1', haloId: 1724, name: 'Jacquie Francis', firstName: 'Jacquie',
    lastName: 'Francis', jobTitle: 'Sales Admin', email: 'sales.admin@bourkes.com.au',
    phone: '0864369608', mobile: '0409 060 604', isKeyContact: true,
    isServiceAccount: false, entraOid: 'cb35d595-6dce-4bb3-bd7d-44a30b37c136',
    haloInactive: false,
  }];
  const plan = planContactImport([contact()], existing, DEFAULT_FILTER);
  assert.equal(plan.counts.unchanged, 1);
  assert.equal(plan.counts.update, 0);
  assert.equal(plan.counts.create, 0);
});

test('a changed job title is an update, and it says which field', () => {
  const existing = [{ id: 'row1', haloId: 1724, name: 'Jacquie Francis', jobTitle: 'Reception' }];
  const plan = planContactImport([contact()], existing, DEFAULT_FILTER);
  assert.equal(plan.counts.update, 1);
  assert.ok(plan.update[0].changes.includes('jobTitle'));
});

test('Halo saying somebody has left is a change in its own right', () => {
  const existing = [{ id: 'row1', haloId: 1724, name: 'Jacquie Francis', haloInactive: false }];
  const changes = changedFields(existing[0], contact({ inactive: true }));
  assert.ok(changes.includes('haloInactive'));
});

test('a contact typed by hand is invisible to the import', () => {
  // Hand written beats imported, and the simplest way to guarantee that is
  // an import that cannot see the row at all.
  const existing = [
    { id: 'typed', haloId: null, name: 'Somebody we were told about by phone' },
  ];
  const plan = planContactImport([contact()], existing, DEFAULT_FILTER);
  assert.equal(plan.counts.create, 1);
  assert.equal(plan.counts.update, 0);
  assert.equal(plan.missing.length, 0, 'a hand written contact is never "missing from Halo"');
});

test('here and no longer in Halo is reported, not deleted', () => {
  const existing = [{ id: 'row1', haloId: 999, name: 'Left the company' }];
  const plan = planContactImport([contact()], existing, DEFAULT_FILTER);
  assert.equal(plan.counts.missing, 1);
  assert.equal(plan.missing[0].name, 'Left the company');
});

test('the summary says every number, including the zeroes that matter', () => {
  const said = describeImport(planContactImport([contact()], [], DEFAULT_FILTER));
  assert.match(said, /1 new/);
  assert.match(said, /0 changed/);
  assert.match(said, /0 already right/);
});

test('a filter with rubbish in it falls back rather than letting everything through', () => {
  const rules = normaliseFilter({ includeInactive: 'yes please', requireEmail: null });
  assert.equal(rules.includeInactive, false);
  assert.equal(rules.requireEmail, true);
});

// --- what a real import of 11,353 contacts turned up -------------------------

test('something that is not an address is not an address', () => {
  // A real Halo contact had "akanksha" in the email field. Treating that
  // as an address puts a mailto link on a screen that goes nowhere.
  assert.equal(isAddress('akanksha'), false);
  assert.equal(isAddress('nobody@nowhere'), false, 'no dot in the domain');
  assert.equal(isAddress('two@at@signs.com'), false);
  assert.equal(isAddress(''), false);
  assert.equal(isAddress(null), false);
  assert.equal(isAddress(' sales.admin@bourkes.com.au '), true);
});

test('a bad address is left out for a different reason than a missing one', () => {
  // One is a gap. The other is a mistake somebody can go and fix in Halo
  // this afternoon, and saying so is the difference between a number and
  // a job.
  assert.equal(excludedBy(contact({ emailaddress: 'akanksha' }), DEFAULT_FILTER), 'badEmail');
  assert.equal(excludedBy(contact({ emailaddress: '' }), DEFAULT_FILTER), 'noEmail');
});

test('what Halo actually had is kept even when it is rubbish', () => {
  const c = contact({ emailaddress: 'akanksha' });
  assert.equal(c.email, null, 'not treated as an address');
  assert.equal(c.emailAsWritten, 'akanksha', 'but not thrown away either');
});

test('two Halo records with one address are reported, not merged', () => {
  // A real import found pairs: same name, same address, two Halo ids.
  // Halo has both, so both come in. Collapsing them here would invent a
  // decision nobody took.
  const plan = planContactImport([
    contact({ id: 1, name: 'Andy Cure', emailaddress: 'maintenance@campusperth.com' }),
    contact({ id: 2, name: 'Andy Cure', emailaddress: 'maintenance@campusperth.com' }),
    contact({ id: 3, name: 'Someone Else', emailaddress: 'else@campusperth.com' }),
  ], [], DEFAULT_FILTER);

  assert.equal(plan.counts.create, 3, 'both still come in');
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.duplicates[0].count, 2);
  assert.deepEqual(plan.duplicates[0].haloIds, [1, 2]);
  assert.deepEqual(plan.duplicates[0].names, ['Andy Cure']);
});

test('duplicates are found across different names too', () => {
  const plan = planContactImport([
    contact({ id: 1, name: 'Accounts', emailaddress: 'ap@campusperth.com' }),
    contact({ id: 2, name: 'Accounts Payable', emailaddress: 'ap@campusperth.com' }),
  ], [], DEFAULT_FILTER);
  assert.deepEqual(plan.duplicates[0].names, ['Accounts', 'Accounts Payable']);
});

// --- there is no API user flag in Halo ---------------------------------------

test('Halo has no API user field, so the name is all there is to go on', () => {
  // Checked against 3,257 live contacts on 23/11/2026: no isapiuser, no
  // api_user, no issystemuser, and `use` is "user" on every single one.
  // isserviceaccount is true on 2,321 of them and misses the rest.
  assert.equal(looksAutomated({ name: 'no-reply@artsource.net.au' }), true);
  assert.equal(looksAutomated({ name: 'Scanner' }), true);
  assert.equal(looksAutomated({ name: 'On-Premises Directory Synchronization' }), true);
  assert.equal(looksAutomated({ name: 'Team Board Room System' }), true, 'Halo does not flag this one');
  assert.equal(looksAutomated({ name: 'DHCP Service' }), true);
  assert.equal(looksAutomated({ name: 'Service Account for CW Reports' }), true);
  assert.equal(looksAutomated({ name: 'Somebody', email: 'alerts@example.com' }), true);
  assert.equal(looksAutomated({ name: 'API User' }), true);
  assert.equal(looksAutomated({ name: 'Somebody', email: 'api-integration@example.com' }), true);
});

test('the guess does not catch people', () => {
  // The cost of a false positive here is a person quietly missing from a
  // contact list, which is worse than a scanner being in one.
  for (const name of [
    'Jacquie Francis', 'Maree Overton', 'Andy Cure', 'Rosemary Service',
    'Api Nguyen', 'Mark Roomer', 'Pierre-Yves Sarrat',
  ]) {
    assert.equal(looksAutomated({ name }), false, `${name} is a person`);
  }
});

test('the guess is off unless somebody turns it on', () => {
  assert.equal(DEFAULT_FILTER.excludeAutomated, false);
  const board = contact({ name: 'Team Board Room System', isserviceaccount: false });
  assert.equal(excludedBy(board, DEFAULT_FILTER), null, 'in by default');
  assert.equal(excludedBy(board, { excludeAutomated: true }), 'automated');
});

test('a guess lists every single thing it caught, not a sample of five', () => {
  // A flag somebody ticked in Halo needs an example. A pattern this file
  // invented needs an audit.
  const many = [];
  for (let i = 0; i < 30; i += 1) {
    many.push(contact({ id: 900 + i, name: `Scanner ${i}`, isserviceaccount: false }));
  }
  const plan = planContactImport(many, [], { excludeAutomated: true });
  const bucket = plan.excluded.find((b) => b.reason === 'automated');
  assert.equal(bucket.count, 30);
  assert.equal(bucket.sample.length, 30, 'every one of them');
  assert.equal(bucket.everyOne, true);
});

test('the reason says it is a guess, in the words on the screen', () => {
  const plan = planContactImport(
    [contact({ name: 'Scanner', isserviceaccount: false })], [], { excludeAutomated: true },
  );
  assert.match(plan.excluded[0].text, /guess rather than a flag/);
});

test('tightening a filter does not reach back, and says so', () => {
  // Somebody ticks "leave out board rooms" expecting the board rooms to
  // go. They do not: a filter decides what comes in. Saying nothing here
  // would let somebody believe the list had been cleaned.
  const boardroom = contact({ id: 77, name: 'Boardroom', isserviceaccount: false });
  const existing = [{ id: 'row77', haloId: 77, name: 'Boardroom' }];

  const loose = planContactImport([boardroom], existing, DEFAULT_FILTER);
  assert.equal(loose.counts.nowExcluded, 0);

  const tight = planContactImport([boardroom], existing, { excludeAutomated: true });
  assert.equal(tight.counts.nowExcluded, 1);
  assert.equal(tight.nowExcluded[0].name, 'Boardroom');
  assert.match(tight.nowExcluded[0].text, /guess rather than a flag/);
  // And it is not counted as an update or a deletion, because it is neither.
  assert.equal(tight.counts.update, 0);
  assert.equal(tight.counts.missing, 0);
});

test('a contact excluded and not already here is not reported as now excluded', () => {
  const plan = planContactImport(
    [contact({ id: 78, name: 'Boardroom', isserviceaccount: false })], [], { excludeAutomated: true },
  );
  assert.equal(plan.counts.nowExcluded, 0);
  assert.equal(plan.counts.excluded, 1);
});
