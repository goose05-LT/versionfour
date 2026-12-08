// Where a certificate is installed: the rules, without a database.
//
// The store already has its own tests against real SQL. These are the
// decisions that sit in front of it, and three of them are the kind that
// fail quietly: a row that says where twice, a record nobody has
// confirmed in two years drawn the same as one confirmed this morning,
// and a certificate with no recorded expiry sorted as though it were the
// most urgent thing on the page.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TARGETS,
  confidence,
  daysSince,
  describeCertificatesHere,
  describeWhere,
  installationEdit,
  summarise,
  validateInstallation,
} from '../src/domain/certificateInstallations.js';

const TODAY = new Date('2026-12-08T04:00:00Z');
const ago = (days) => new Date(TODAY.getTime() - days * 86400000).toISOString();

// --- saying where ------------------------------------------------------------

test('the three ways to say where are the three the table allows', () => {
  assert.deepEqual(TARGETS.map((t) => t.key), ['asset', 'system', 'location']);
});

test('a row has to say where', () => {
  const result = validateInstallation({ note: 'IIS binding on 443.' });
  assert.equal(result.ok, false);
  assert.match(result.error, /where it is installed/);
});

test('a row says where once', () => {
  // Two facts in one row, and nobody can later tell which was meant.
  // The database refuses it too; this says so in words rather than
  // letting a constraint violation reach the screen as a 500.
  const result = validateInstallation({
    installedOnAssetId: 'a-uuid',
    location: 'The comms room',
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /once/);
});

test('a typed location is a real answer, not a fallback to refuse', () => {
  // Documentation has to be able to record a true thing about a server
  // nobody has got round to documenting. Refusing it until somebody
  // creates an asset is how a person stops writing things down.
  const result = validateInstallation({
    location: '  The old Exchange box in the comms room  ',
    note: 'Ring Dave first.',
  });
  assert.equal(result.ok, true);
  assert.equal(result.installation.location, 'The old Exchange box in the comms room');
  assert.equal(result.installation.installedOnAssetId, null);
  assert.equal(result.installation.installedOnSystemId, null);
});

test('a blank note is absent rather than an empty string', () => {
  const result = validateInstallation({ location: 'Somewhere', note: '   ' });
  assert.equal(result.installation.note, null);
});

test('whitespace alone is not a location', () => {
  assert.equal(validateInstallation({ location: '   ' }).ok, false);
});

// --- changing a row that already exists --------------------------------------

test('moving a certificate from a server to a typed location is allowed', () => {
  // The bug this exists for: merging the sent row over the stored one
  // put the old asset id back, so the edit came out as two answers and
  // was refused with "you said where twice". Nobody said where twice.
  const edit = installationEdit({
    installedOnAssetId: null,
    installedOnSystemId: null,
    location: 'The old Exchange box in the comms room',
    note: 'Ring Dave first.',
  });
  assert.equal(edit.ok, true);
  assert.equal(edit.confirm, false);
  assert.equal(edit.installation.location, 'The old Exchange box in the comms room');
  assert.equal(edit.installation.installedOnAssetId, null);
});

test('an edit is read as sent, so clearing the note clears it', () => {
  const edit = installationEdit({ location: 'The comms room', note: '' });
  assert.equal(edit.installation.note, null);
});

test('"I have checked this" says nothing about where, and is not an empty row', () => {
  const edit = installationEdit({ confirm: true });
  assert.equal(edit.ok, true);
  assert.equal(edit.confirm, true);
  assert.equal(edit.installation, null);
});

test('an edit that says where nowhere is still refused', () => {
  const edit = installationEdit({ note: 'Just a note.' });
  assert.equal(edit.ok, false);
  assert.equal(edit.confirm, false);
});

// --- whether anybody still believes it ---------------------------------------

test('never confirmed is its own state, not stale', () => {
  const c = confidence({ confirmedAt: null }, TODAY);
  assert.equal(c.key, 'unconfirmed');
  assert.equal(c.severity, 'warn');
  assert.equal(c.days, null);
});

test('confirmed this week is not flagged at all', () => {
  assert.equal(confidence({ confirmedAt: ago(3) }, TODAY).severity, null);
});

test('six months is worth a look, a year is worth going to check', () => {
  assert.equal(confidence({ confirmedAt: ago(200) }, TODAY).key, 'stale');
  assert.equal(confidence({ confirmedAt: ago(200) }, TODAY).severity, 'warn');
  assert.equal(confidence({ confirmedAt: ago(400) }, TODAY).key, 'old');
  assert.equal(confidence({ confirmedAt: ago(400) }, TODAY).severity, 'bad');
});

test('daysSince reads a timestamp rather than guessing at one', () => {
  assert.equal(daysSince(ago(10), TODAY), 10);
  assert.equal(daysSince(null, TODAY), null);
  assert.equal(daysSince('not a date', TODAY), null);
});

// --- where, in words ---------------------------------------------------------

test('an archived server still reads, and says it is archived', () => {
  // A server archived when a client was offboarded still had this
  // certificate on it, and a row that goes blank reads as though
  // somebody deleted the record.
  const where = describeWhere({
    installedOnAssetId: 'a1',
    installedOnAssetName: 'OFC-WEB01',
    installedOnAssetArchivedAt: '2026-06-01T00:00:00Z',
  });
  assert.equal(where.name, 'OFC-WEB01');
  assert.equal(where.archived, true);
  assert.equal(where.documented, true);
});

test('a typed location says plainly that it is not documented', () => {
  const where = describeWhere({ location: 'The comms room' });
  assert.equal(where.kind, 'location');
  assert.equal(where.documented, false);
});

test('a target that has gone says so rather than going blank', () => {
  const where = describeWhere({ installedOnAssetId: 'gone', installedOnAssetName: null });
  assert.match(where.name, /no longer exists/);
});

test('summarise counts the places worth doing something about', () => {
  const { counts } = summarise([
    { id: '1', installedOnAssetId: 'a', installedOnAssetName: 'WEB01', confirmedAt: ago(2) },
    { id: '2', location: 'The comms room', confirmedAt: ago(400) },
    { id: '3', installedOnSystemId: 's', installedOnSystemName: 'Microsoft 365', confirmedAt: null },
  ], TODAY);
  assert.equal(counts.places, 3);
  assert.equal(counts.undocumented, 1);
  assert.equal(counts.needChecking, 2);
});

// --- what breaks here --------------------------------------------------------

test('a typed expiry beats the registrar\'s, and says so', () => {
  const { certificates } = describeCertificatesHere([{
    id: 'i1', certificateId: 'c1', certificateName: '*.example.com',
    certificateFields: { expires_on: '2027-01-01' },
    certificateImportedFields: { expires_on: { value: '2026-12-10' } },
  }], TODAY);
  assert.equal(certificates[0].expiresOn, '2027-01-01');
  assert.equal(certificates[0].expiresOrigin, 'typed');
});

test('the registrar\'s expiry is used when nobody has typed one', () => {
  const { certificates } = describeCertificatesHere([{
    id: 'i1', certificateId: 'c1', certificateName: '*.example.com',
    certificateImportedFields: { expires_on: { value: '2026-12-10' } },
  }], TODAY);
  assert.equal(certificates[0].expiresOn, '2026-12-10');
  assert.equal(certificates[0].expiresOrigin, 'imported');
  assert.equal(certificates[0].daysLeft, 2);
});

test('no expiry recorded is not a certificate that never expires', () => {
  const { certificates, counts } = describeCertificatesHere([{
    id: 'i1', certificateId: 'c1', certificateName: 'mail.example.com',
  }], TODAY);
  assert.equal(certificates[0].expiresOn, null);
  assert.equal(certificates[0].daysLeft, null);
  assert.equal(counts.expiryUnknown, 1);
});

test('soonest first, and unknown last rather than first', () => {
  // Sorting an unknown expiry as though it were zero days away would
  // put every undocumented certificate above the one lapsing on
  // Thursday. Unknown is not urgent, it is unknown.
  const { certificates, counts } = describeCertificatesHere([
    { id: '1', certificateId: 'c1', certificateName: 'later', certificateImportedFields: { expires_on: { value: '2027-06-01' } } },
    { id: '2', certificateId: 'c2', certificateName: 'unknown' },
    { id: '3', certificateId: 'c3', certificateName: 'thursday', certificateImportedFields: { expires_on: { value: '2026-12-10' } } },
    { id: '4', certificateId: 'c4', certificateName: 'lapsed', certificateImportedFields: { expires_on: { value: '2026-11-01' } } },
  ], TODAY);

  assert.deepEqual(certificates.map((c) => c.name), ['lapsed', 'thursday', 'later', 'unknown']);
  assert.equal(certificates[0].daysLeft, -37);
  assert.equal(counts.expiringSoon, 2);
  assert.equal(counts.here, 4);
});

test('nothing installed here is an empty answer, not an error', () => {
  const { certificates, counts } = describeCertificatesHere([], TODAY);
  assert.deepEqual(certificates, []);
  assert.equal(counts.here, 0);
});
