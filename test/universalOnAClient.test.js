// What "applies everywhere" looks like from one client's page.
//
// Glyn, 07/12/2026: "I would also not want to show all universal
// documents at a client level. That would create a lot of noise."
//
// The noise compounds. Every universal guide written makes every
// client page longer without saying one new thing about any client,
// and at forty of them the documentation somebody actually wrote
// about this client is below a list of documents written about
// nobody in particular.
//
// One part of it is not noise, and is the reason this is a summary
// rather than a deletion: the ones this client does differently.
// "We do not do backups that way" is the sentence somebody needs
// before following the standard guide at 2am, and it is the whole
// reason instead_of_id exists.
//
// So: a count, and the departures.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { universalSummary } from '../src/domain/documents.js';

const universal = [
  { id: 'u1', title: 'How we do backups', domainId: 'd1', domainName: 'Backup' },
  { id: 'u2', title: 'How we patch', domainId: 'd2', domainName: 'Endpoints' },
  { id: 'u3', title: 'How we offboard', domainId: null, domainName: null },
];

describe('a client who follows every standard', () => {
  const summary = universalSummary(universal, new Map());

  it('is told how many there are and that none are departed from', () => {
    assert.equal(summary.total, 3);
    assert.equal(summary.exceptionCount, 0);
    assert.deepEqual(summary.exceptions, []);
  });

  it('carries no document bodies, because that is the noise', () => {
    // The point of the change. A client page used to fetch and draw
    // the whole universal library; now it carries three numbers and
    // whatever is genuinely about this client.
    assert.equal(JSON.stringify(summary).includes('body'), false);
  });
});

describe('a client who does two things differently', () => {
  const exceptions = new Map([
    ['u1', { id: 'c1', title: 'Backups: weekly tape offsite', status: 'current' }],
    ['u3', { id: 'c3', title: 'Offboarding: HR signs first', status: 'draft' }],
  ]);
  const summary = universalSummary(universal, exceptions);

  it('still counts all of them, so the page is honest about what is not shown', () => {
    assert.equal(summary.total, 3);
  });

  it('counts the departures separately rather than making the screen work it out', () => {
    // Both numbers appear in one sentence. Deriving one from the
    // other is how they end up disagreeing.
    assert.equal(summary.exceptionCount, 2);
    assert.equal(summary.exceptions.length, 2);
  });

  it('names the standard being departed from and what is done instead', () => {
    const backups = summary.exceptions.find((e) => e.id === 'u1');
    assert.equal(backups.title, 'How we do backups');
    assert.equal(backups.instead.id, 'c1');
    assert.equal(backups.instead.title, 'Backups: weekly tape offsite');
  });

  it('carries the draft state of the local answer', () => {
    // A client whose own version is still a draft is departing from
    // the standard on the strength of something unfinished, and the
    // screen has to be able to say so.
    const offboarding = summary.exceptions.find((e) => e.id === 'u3');
    assert.equal(offboarding.instead.status, 'draft');
  });

  it('leaves out the ones they follow', () => {
    assert.equal(summary.exceptions.some((e) => e.id === 'u2'), false);
  });

  it('puts them in a settled order', () => {
    assert.deepEqual(summary.exceptions.map((e) => e.title),
      ['How we do backups', 'How we offboard']);
  });

  it('keeps the domain of the standard, where it has one', () => {
    assert.equal(summary.exceptions.find((e) => e.id === 'u1').domainName, 'Backup');
    assert.equal(summary.exceptions.find((e) => e.id === 'u3').domainName, null);
  });
});

describe('what it does with nothing', () => {
  it('no universal documents at all', () => {
    const summary = universalSummary([], new Map());
    assert.deepEqual(summary, { total: 0, exceptionCount: 0, exceptions: [] });
  });

  it('called with no arguments', () => {
    assert.equal(universalSummary().total, 0);
  });

  it('takes a plain object as well as a Map', () => {
    // The store returns a Map. A plain object is what a test or a
    // future caller reaches for first, and refusing it would be a
    // crash a long way from the cause.
    const summary = universalSummary(universal, { u2: { id: 'c2', title: 'Patching: Tuesdays' } });
    assert.equal(summary.exceptionCount, 1);
    assert.equal(summary.exceptions[0].instead.title, 'Patching: Tuesdays');
  });
});
