// Which boxes on an asset's field form count as something a person
// typed, now that the box shows an imported value rather than sitting
// empty under one.
//
// Worth its own test because the failure is silent and permanent. Press
// Save on a form nobody edited, get this wrong, and every one of the
// registrar's facts is stored as a hand written value. From then on the
// import cannot correct any of them, because hand written beats
// imported, and the record quietly stops tracking the registrar while
// looking exactly as though it still does.

import assert from 'node:assert/strict';
import test from 'node:test';

import { typedValues } from '../public/fieldOrigin.js';

const imported = (shown) => ({ shown, hadTyped: false });
const mine = (shown) => ({ shown, hadTyped: true });

test('a form nobody edited sends nothing at all', () => {
  const drawn = new Map([
    ['expires_on', imported('2027-11-14')],
    ['auto_renew', imported('true')],
    ['registrar', imported('Synergy Wholesale')],
  ]);
  const now = { expires_on: '2027-11-14', auto_renew: 'true', registrar: 'Synergy Wholesale' };
  assert.deepEqual(typedValues(drawn, now), {});
});

test('a value typed over an imported one is sent', () => {
  const drawn = new Map([['expires_on', imported('2027-11-14')]]);
  assert.deepEqual(
    typedValues(drawn, { expires_on: '2027-11-15' }),
    { expires_on: '2027-11-15' },
  );
});

test('a value somebody already typed is sent even when it has not changed', () => {
  // Left out, the server would store nothing for it and the save would
  // quietly delete what they wrote last time.
  const drawn = new Map([['notes', mine('Renewed by hand each year.')]]);
  assert.deepEqual(
    typedValues(drawn, { notes: 'Renewed by hand each year.' }),
    { notes: 'Renewed by hand each year.' },
  );
});

test('clearing something somebody typed is sent, so it can be cleared', () => {
  const drawn = new Map([['notes', mine('Out of date.')]]);
  assert.deepEqual(typedValues(drawn, { notes: '' }), { notes: '' });
});

test('an empty box that was always empty is not an answer', () => {
  const drawn = new Map([['id_protect', imported('')]]);
  assert.deepEqual(typedValues(drawn, { id_protect: '' }), {});
});

test('a field the form did not draw is sent rather than guessed at', () => {
  // Nothing should reach here unseen, but dropping a value because this
  // function has not heard of it would lose somebody's typing.
  assert.deepEqual(typedValues(new Map(), { stray: 'typed' }), { stray: 'typed' });
});

test('a mixed form sends only the parts a person is responsible for', () => {
  const drawn = new Map([
    ['expires_on', imported('2027-11-14')],
    ['auto_renew', imported('true')],
    ['registrar_status', imported('ok')],
    ['notes', mine('Watch this one.')],
  ]);
  const now = {
    expires_on: '2027-11-14',
    auto_renew: 'false',
    registrar_status: 'ok',
    notes: 'Watch this one.',
  };
  assert.deepEqual(typedValues(drawn, now), {
    auto_renew: 'false',
    notes: 'Watch this one.',
  });
});

test('takes a plain object as well as a Map', () => {
  assert.deepEqual(
    typedValues({ expires_on: imported('2027-11-14') }, { expires_on: '2027-11-14' }),
    {},
  );
});
