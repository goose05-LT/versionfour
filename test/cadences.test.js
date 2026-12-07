import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CADENCES, CADENCE_KEYS, cadenceName, cadenceOrder, isCadence, timesPerYear,
} from '../src/domain/cadences.js';

test('the four periods Lindentech sells, most often first', () => {
  assert.deepEqual(CADENCE_KEYS, ['monthly', 'quarterly', 'six_monthly', 'yearly']);
});

test('a period is named for a person, not keyed', () => {
  assert.equal(cadenceName('six_monthly'), 'Six monthly');
  assert.equal(cadenceName('yearly'), 'Yearly');
});

test('nothing said reads differently from something unrecognised', () => {
  assert.equal(cadenceName(null), 'not said');
  assert.equal(cadenceName(undefined), 'not said');
  assert.equal(cadenceName(''), 'not said');
  assert.equal(cadenceName('fortnightly'), 'an unknown period');
});

test('only the four are periods', () => {
  assert.equal(isCadence('quarterly'), true);
  assert.equal(isCadence('fortnightly'), false);
  assert.equal(isCadence(null), false);
  assert.equal(isCadence(''), false);
});

test('sorting puts the most frequent first and the unknown last', () => {
  const keys = ['yearly', 'nonsense', 'monthly', 'quarterly'];
  keys.sort((a, b) => cadenceOrder(a) - cadenceOrder(b));
  assert.deepEqual(keys, ['monthly', 'quarterly', 'yearly', 'nonsense']);
});

test('times per year is null when nothing was said, never one', () => {
  assert.equal(timesPerYear('quarterly'), 4);
  assert.equal(timesPerYear('six_monthly'), 2);
  assert.equal(timesPerYear(null), null);
  assert.equal(timesPerYear('fortnightly'), null);
});

test('the list cannot be edited by a caller', () => {
  assert.throws(() => { CADENCES.push({ key: 'daily', name: 'Daily' }); });
  assert.throws(() => { CADENCES[0].name = 'Every month'; });
});
