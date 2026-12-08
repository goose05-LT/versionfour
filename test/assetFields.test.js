import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FIELD_TYPES,
  keyFromLabel,
  uniqueKey,
  cleanOptions,
  validateField,
  coerceValue,
  validateValues,
  groupBySection,
  completeness,
} from '../src/domain/assetFields.js';

test('six field types, and that is the design rather than a stage', () => {
  // Growing this list is a decision, not a tweak. The test is here to
  // make somebody say so out loud.
  assert.equal(FIELD_TYPES.length, 6);
  assert.deepEqual(FIELD_TYPES.map((t) => t.key),
    ['text', 'longtext', 'number', 'date', 'boolean', 'select']);
});

test('a key is made from the label and survives the label changing', () => {
  assert.equal(keyFromLabel('Expiry date'), 'expiry_date');
  assert.equal(keyFromLabel('  Renewal / Expiry  '), 'renewal_expiry');
  assert.equal(keyFromLabel('MFA?'), 'mfa');
  // A label of nothing but punctuation would make an empty key, which
  // would then collide with the next one.
  assert.equal(keyFromLabel('???'), null);
  assert.equal(keyFromLabel(''), null);
});

test('two fields that would share a key get different ones', () => {
  assert.equal(uniqueKey('Notes', []), 'notes');
  assert.equal(uniqueKey('Notes!', ['notes']), 'notes_2');
  assert.equal(uniqueKey('Notes', ['notes', 'notes_2']), 'notes_3');
});

test('pick list choices are tidied and deduplicated', () => {
  assert.deepEqual(cleanOptions([' Daily ', 'Daily', 'weekly', '', null, 'Weekly']),
    ['Daily', 'weekly']);
  assert.deepEqual(cleanOptions('not a list'), []);
});

test('a pick list with one choice is not a choice', () => {
  const r = validateField({ label: 'Frequency', fieldType: 'select', options: ['Daily'] });
  assert.equal(r.ok, false);
  assert.match(r.error, /at least two/);
});

test('a field needs a label and a real type', () => {
  assert.match(validateField({ label: '  ' }).error, /needs a label/);
  assert.match(validateField({ label: 'X', fieldType: 'formula' }).error, /not a field type/);
  assert.match(validateField({ label: 'x'.repeat(61) }).error, /at most 60/);
});

test('a good field comes back tidied', () => {
  const r = validateField({
    label: '  Renewal  date ', fieldType: 'date', section: ' Contract ',
    help: ' when it   lapses ', required: true, position: '3',
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.field, {
    key: 'renewal_date',
    label: 'Renewal date',
    fieldType: 'date',
    options: [],
    section: 'Contract',
    help: 'when it lapses',
    required: true,
    position: 3,
  });
});

test('options are dropped for every type that is not a pick list', () => {
  const r = validateField({ label: 'Notes', fieldType: 'text', options: ['a', 'b'] });
  assert.deepEqual(r.field.options, []);
});

// --- values ------------------------------------------------------------------

const DATE = { key: 'expiry', label: 'Expiry', fieldType: 'date', required: false };
const NUM = { key: 'size', label: 'Size', fieldType: 'number', required: false };
const BOOL = { key: 'mfa', label: 'MFA', fieldType: 'boolean', required: false };
const PICK = {
  key: 'freq', label: 'Frequency', fieldType: 'select',
  options: ['Daily', 'Weekly'], required: false,
};

test('blank is allowed, because a half filled record is the normal state', () => {
  for (const field of [DATE, NUM, BOOL, PICK]) {
    assert.deepEqual(coerceValue(field, ''), { ok: true, value: null }, field.key);
    assert.deepEqual(coerceValue(field, undefined), { ok: true, value: null }, field.key);
  }
});

test('blank is refused on a required field, and only there', () => {
  const r = coerceValue({ ...DATE, required: true }, '');
  assert.equal(r.ok, false);
  assert.match(r.error, /Expiry is required/);
});

test('a date that is not a real day is refused', () => {
  assert.deepEqual(coerceValue(DATE, '2026-11-24'), { ok: true, value: '2026-11-24' });
  // Parses into March, and would otherwise be stored as a day nobody
  // typed, which is exactly the quiet wrongness this product is for
  // avoiding.
  assert.equal(coerceValue(DATE, '2026-02-31').ok, false);
  assert.equal(coerceValue(DATE, '24/11/2026').ok, false);
  assert.equal(coerceValue(DATE, 'next tuesday').ok, false);
});

test('a number has to be one', () => {
  assert.deepEqual(coerceValue(NUM, '42'), { ok: true, value: 42 });
  assert.deepEqual(coerceValue(NUM, 1.5), { ok: true, value: 1.5 });
  assert.equal(coerceValue(NUM, 'lots').ok, false);
});

test('yes or no, and nothing else', () => {
  assert.deepEqual(coerceValue(BOOL, 'true'), { ok: true, value: true });
  assert.deepEqual(coerceValue(BOOL, false), { ok: true, value: false });
  assert.equal(coerceValue(BOOL, 'maybe').ok, false);
  // False is a real answer and must survive, rather than being treated
  // as blank by anything that tests truthiness.
  assert.deepEqual(validateValues([BOOL], { mfa: false }).values, { mfa: false });
});

test('a pick list only takes its own choices', () => {
  assert.deepEqual(coerceValue(PICK, 'Daily'), { ok: true, value: 'Daily' });
  assert.equal(coerceValue(PICK, 'Hourly').ok, false);
  // Never trust a computed value from the client: the browser can send
  // anything, and the list is checked here rather than in the dropdown.
  assert.match(coerceValue(PICK, 'Hourly').error, /not one of the choices/);
});

test('a blank is not stored, so unanswered and answered-with-nothing differ', () => {
  const r = validateValues([DATE, NUM], { expiry: '', size: 7 });
  assert.deepEqual(r.values, { size: 7 });
  assert.equal('expiry' in r.values, false);
});

test('a value for a field that no longer exists is dropped, not refused', () => {
  // The usual cause is a field removed while somebody had the form open,
  // and losing the rest of their typing over it would be worse.
  const r = validateValues([NUM], { size: 7, gone: 'typed ages ago' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, { size: 7 });
  assert.deepEqual(r.dropped, ['gone']);
});

test('every problem is reported, not just the first', () => {
  const r = validateValues([DATE, NUM, PICK], {
    expiry: 'soon', size: 'big', freq: 'Hourly',
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems.map((p) => p.key), ['expiry', 'size', 'freq']);
});

// --- drawing -----------------------------------------------------------------

test('fields group by section, unnamed first, in position order', () => {
  const groups = groupBySection([
    { key: 'c', label: 'C', section: 'Contract', position: 2 },
    { key: 'a', label: 'A', section: null, position: 1 },
    { key: 'b', label: 'B', section: 'Contract', position: 1 },
  ]);
  assert.deepEqual(groups.map((g) => g.section), [null, 'Contract']);
  assert.deepEqual(groups[1].fields.map((f) => f.key), ['b', 'c']);
});

test('completeness counts answers and names what is required and missing', () => {
  const fields = [
    { key: 'a', label: 'A', required: true },
    { key: 'b', label: 'B', required: false },
    { key: 'c', label: 'C', required: true },
  ];
  const r = completeness(fields, { a: 'yes', b: null });
  assert.equal(r.total, 3);
  assert.equal(r.answered, 1);
  assert.deepEqual(r.missingRequired, ['C']);
});

test('a false answer counts as answered', () => {
  // Somebody said no. That is documentation, and counting it as a gap
  // would tell them to go and answer a question they have answered.
  const r = completeness([{ key: 'mfa', label: 'MFA', required: true }], { mfa: false });
  assert.equal(r.answered, 1);
  assert.deepEqual(r.missingRequired, []);
});

// --- which fields earn a column -----------------------------------------------
//
// Glyn, 08/12/2026, on the Bourkes domain list: "would be nice to have
// the registrar in the overview so you can see all domains at a glance."

import { listColumns } from '../src/domain/assetFields.js';

const field = (key, over = {}) => ({
  key, label: key, fieldType: 'text', position: 0, options: [], ...over,
});

test('columns follow the order the type puts its fields in', () => {
  // Not alphabetical. The order on the type is already a statement
  // about what matters most, made by whoever set the type up.
  const fields = [
    field('zebra', { position: 1 }),
    field('apple', { position: 2 }),
    field('mango', { position: 3 }),
  ];
  assert.deepEqual(listColumns(fields).map((f) => f.key), ['zebra', 'apple', 'mango']);
});

test('long text never earns a column', () => {
  // A table cell is one line, and three nameservers or a page of notes
  // in one is unreadable. They are on the record, one click away.
  const fields = [
    field('expires_on', { position: 1, fieldType: 'date' }),
    field('name_servers', { position: 2, fieldType: 'longtext' }),
    field('registrar', { position: 3 }),
  ];
  assert.deepEqual(listColumns(fields).map((f) => f.key), ['expires_on', 'registrar']);
});

test('four columns at most, because a list is a glance', () => {
  const fields = Array.from({ length: 9 }, (_, i) => field(`f${i}`, { position: i }));
  assert.equal(listColumns(fields).length, 4);
});

test('a type with no fields earns no columns, and that is not an error', () => {
  assert.deepEqual(listColumns([]), []);
  assert.deepEqual(listColumns(), []);
});

test('the domain fields give exactly the glance Glyn asked for', async () => {
  const { registrarFieldDefinitions } = await import('../src/domain/registrarFacts.js');
  assert.deepEqual(
    listColumns(registrarFieldDefinitions('domain')).map((f) => f.label),
    ['Expires on', 'Auto renew', 'Registrar', 'Registrar status'],
  );
  // And the certificate list leads with the thing that matters.
  assert.equal(
    listColumns(registrarFieldDefinitions('ssl_certificate'))[0].label,
    'Expires on',
  );
});
