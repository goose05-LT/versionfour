// Joining the domains we have documented to the ones EasyDMARC is
// watching. Pure, so no database.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { matchDomains, normaliseDomain } from '../src/domain/domainMatch.js';

describe('normaliseDomain', () => {
  it('strips a scheme, a path and a trailing dot', () => {
    assert.equal(normaliseDomain('https://example.com/about?x=1#top'), 'example.com');
    assert.equal(normaliseDomain('EXAMPLE.COM.'), 'example.com');
    assert.equal(normaliseDomain('http://example.com:8443/'), 'example.com');
  });

  it('strips a leading www, so an asset typed either way lines up', () => {
    assert.equal(normaliseDomain('www.example.com'), 'example.com');
    assert.equal(normaliseDomain('https://www.example.com/'), 'example.com');
  });

  it('does not strip www from the middle of a name', () => {
    assert.equal(normaliseDomain('wwwtest.example.com'), 'wwwtest.example.com');
  });

  it('refuses anything that is not a domain name', () => {
    // An asset called "Website" must match nothing, not everything.
    assert.equal(normaliseDomain('Website'), '');
    assert.equal(normaliseDomain('Main domain'), '');
    assert.equal(normaliseDomain(''), '');
    assert.equal(normaliseDomain(null), '');
  });
});

function ed(domain, overrides = {}) {
  return {
    domain, type: 'sending', policy: 'reject', enforcing: true,
    spfPassRate: 99, dkimPassRate: 98, compliance: 97, ...overrides,
  };
}

describe('matchDomains', () => {
  it('lines an asset up with what EasyDMARC says about it', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'example.com', status: 'active' }],
      domains: [ed('example.com', { policy: 'quarantine' })],
    });
    assert.equal(result.rows[0].easydmarc.policy, 'quarantine');
    assert.equal(result.rows[0].easydmarc.policyWord, 'at quarantine');
    assert.equal(result.counts.matched, 1);
    assert.equal(result.counts.undocumented, 0);
  });

  it('matches across the spellings people actually use', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'https://www.Example.com/' }],
      domains: [ed('example.com')],
    });
    assert.ok(result.rows[0].easydmarc);
  });

  it('attaches the reading to neither when two assets share a name', () => {
    // Attaching a DMARC policy to the wrong one of a pair is worse than
    // attaching it to neither.
    const result = matchDomains({
      assets: [
        { id: 'a1', name: 'example.com' },
        { id: 'a2', name: 'www.example.com' },
      ],
      domains: [ed('example.com')],
    });
    assert.equal(result.rows[0].easydmarc, null);
    assert.equal(result.rows[1].easydmarc, null);
    assert.equal(result.rows[0].ambiguous, true);
    assert.deepEqual(result.rows[0].ambiguousWith, ['www.example.com']);
    assert.equal(result.counts.ambiguous, 2);
    // And it is still reported as undocumented, so it is visible
    // somewhere rather than vanishing between the two.
    assert.equal(result.counts.undocumented, 1);
  });

  it('names an asset whose name is not a domain name', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'Main website' }],
      domains: [ed('example.com')],
    });
    assert.equal(result.rows[0].notADomainName, true);
    assert.equal(result.rows[0].easydmarc, null);
    assert.equal(result.counts.notADomainName, 1);
    assert.equal(result.counts.unwatched, 0, 'it is not unwatched, it is unmatchable');
  });

  it('lists what EasyDMARC watches and nobody here has written down', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'example.com' }],
      domains: [ed('example.com'), ed('secret.example'), ed('parked.example', { type: 'parked' })],
    });
    assert.deepEqual(result.extra.map((d) => d.domain), ['secret.example', 'parked.example']);
    assert.equal(result.counts.undocumented, 2);
  });

  it('puts the undocumented sending domains at the weakest policy first', () => {
    const result = matchDomains({
      assets: [],
      domains: [
        ed('d.example', { type: 'parked', policy: 'missing' }),
        ed('a.example', { type: 'sending', policy: 'reject' }),
        ed('b.example', { type: 'sending', policy: 'missing' }),
        ed('c.example', { type: 'sending', policy: 'none' }),
      ],
    });
    assert.deepEqual(
      result.extra.map((d) => d.domain),
      ['b.example', 'c.example', 'a.example', 'd.example'],
    );
  });

  it('counts a documented domain EasyDMARC has never heard of', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'old.example' }],
      domains: [ed('example.com')],
    });
    assert.equal(result.counts.unwatched, 1);
    assert.equal(result.counts.undocumented, 1);
  });

  it('says nothing confidently when there is no reading at all', () => {
    const result = matchDomains({
      assets: [{ id: 'a1', name: 'example.com' }],
      domains: [],
    });
    assert.equal(result.rows[0].easydmarc, null);
    assert.equal(result.counts.watched, 0);
    assert.equal(result.counts.undocumented, 0);
  });

  it('survives an empty call', () => {
    const result = matchDomains();
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.extra, []);
    assert.equal(result.counts.documented, 0);
  });
});

test('every policy gets a word a person can read', () => {
  const result = matchDomains({
    assets: [],
    domains: ['reject', 'quarantine', 'none', 'missing', 'invalid']
      .map((policy, i) => ed(`d${i}.example`, { policy })),
  });
  for (const row of result.extra) {
    assert.equal(typeof row.policyWord, 'string', row.policy);
  }
});
