// Joining a client to an organisation in a system that is not Halo.
// Pure, so no database.
//
// The thing these tests exist to stop is two clients ending up joined to
// one organisation, which would put one client's security posture on
// another client's page.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  acceptableProposals,
  matchOrganisations,
  namesMatch,
  normaliseName,
  sentenceFor,
} from '../src/domain/clientLinks.js';

describe('normaliseName', () => {
  it('is case and punctuation insensitive', () => {
    assert.equal(normaliseName('QSM Fabrication'), 'qsm fabrication');
    assert.equal(normaliseName('Q.S.M.  Fabrication!'), 'q s m fabrication');
  });

  it('reads an ampersand as the word', () => {
    assert.equal(normaliseName('Smith & Jones'), 'smith and jones');
    assert.ok(namesMatch('Smith & Jones', 'Smith and Jones'));
  });

  it('strips one trailing company suffix', () => {
    assert.equal(normaliseName('Acme Pty Ltd'), 'acme');
    assert.equal(normaliseName('Acme Limited'), 'acme');
    assert.equal(normaliseName('Acme LLC'), 'acme');
    assert.ok(namesMatch('Acme Pty Ltd', 'Acme'));
  });

  it('strips the suffix once, not repeatedly', () => {
    // A company genuinely called Limited keeps its name.
    assert.equal(normaliseName('Limited Pty Ltd'), 'limited');
  });

  it('leaves words that distinguish real companies alone', () => {
    // Group, Holdings and Services are how two different companies tell
    // themselves apart. Stripping them is how two clients collapse into
    // one match.
    assert.notEqual(normaliseName('Acme Group'), normaliseName('Acme'));
    assert.notEqual(normaliseName('Acme Holdings'), normaliseName('Acme Services'));
  });

  it('returns empty for a name with nothing in it, and empty never matches', () => {
    assert.equal(normaliseName('   '), '');
    assert.equal(normaliseName(null), '');
    assert.equal(namesMatch('', ''), false);
    assert.equal(namesMatch(null, undefined), false);
  });
});

const clients = [
  { id: 'c1', name: 'QSM Fabrication', status: 'active' },
  { id: 'c2', name: 'Acme Pty Ltd', status: 'active' },
  { id: 'c3', name: 'Beta Holdings', status: 'active' },
  { id: 'c4', name: 'Beta Holdings', status: 'archived' },
];

describe('matchOrganisations', () => {
  it('proposes an unambiguous name match without claiming it', () => {
    const result = matchOrganisations({
      organisations: [{ id: 101, name: 'Acme' }],
      clients,
    });
    const row = result.rows[0];
    assert.equal(row.state, 'proposed');
    assert.equal(row.clientId, 'c2');
    assert.equal(row.matchedBy, null, 'a proposal is not a match until somebody says so');
    assert.equal(row.confirmedAt, null);
  });

  it('refuses to guess when two clients have the same name', () => {
    const result = matchOrganisations({
      organisations: [{ id: 102, name: 'Beta Holdings' }],
      clients,
    });
    assert.equal(result.rows[0].state, 'ambiguous');
    assert.equal(result.rows[0].clientId, null);
    assert.equal(result.rows[0].candidates.length, 2);
  });

  it('says nothing matched rather than reaching for the nearest thing', () => {
    const result = matchOrganisations({
      organisations: [{ id: 103, name: 'Someone Else Entirely' }],
      clients,
    });
    assert.equal(result.rows[0].state, 'unmatched');
    assert.equal(result.rows[0].candidates.length, 0);
  });

  it('reports an existing link as linked, and names who it is for', () => {
    const result = matchOrganisations({
      organisations: [{ id: 101, name: 'Acme' }],
      clients,
      links: [{
        clientId: 'c2', externalId: '101', externalName: 'Acme',
        matchedBy: 'person', confirmedAt: '2026-11-25T00:00:00Z',
      }],
    });
    const row = result.rows[0];
    assert.equal(row.state, 'linked');
    assert.equal(row.clientName, 'Acme Pty Ltd');
    assert.equal(row.matchedBy, 'person');
  });

  it('matches an id whether it arrives as a number or a string', () => {
    const result = matchOrganisations({
      organisations: [{ id: 101, name: 'Acme' }],
      clients,
      links: [{ clientId: 'c2', externalId: 101, matchedBy: 'name' }],
    });
    assert.equal(result.rows[0].state, 'linked');
  });

  it('never proposes a client that is already joined to another organisation', () => {
    const result = matchOrganisations({
      organisations: [
        { id: 101, name: 'Acme' },
        { id: 999, name: 'Acme Pty Ltd' },
      ],
      clients,
      links: [{ clientId: 'c2', externalId: '101', matchedBy: 'person', confirmedAt: 'x' }],
    });
    const second = result.rows.find((r) => r.externalId === '999');
    assert.equal(second.state, 'unmatched');
    assert.equal(second.clientId, null);
  });

  it('names a renamed organisation rather than quietly accepting it', () => {
    const result = matchOrganisations({
      organisations: [{ id: 101, name: 'Acme Group' }],
      clients,
      links: [{
        clientId: 'c2', externalId: '101', externalName: 'Acme',
        matchedBy: 'person', confirmedAt: 'x',
      }],
    });
    assert.equal(result.rows[0].renamedFrom, 'Acme');
  });

  it('surfaces a link the vendor no longer reports, and does not drop it', () => {
    const result = matchOrganisations({
      organisations: [],
      clients,
      links: [{ clientId: 'c2', externalId: '101', externalName: 'Acme', matchedBy: 'person', confirmedAt: 'x' }],
    });
    assert.equal(result.missing.length, 1);
    assert.equal(result.missing[0].clientName, 'Acme Pty Ltd');
    assert.equal(result.counts.linked, 0);
  });

  it('lists the clients nothing is joined to', () => {
    const result = matchOrganisations({
      organisations: [{ id: 101, name: 'Acme' }],
      clients,
      links: [{ clientId: 'c2', externalId: '101', matchedBy: 'person', confirmedAt: 'x' }],
    });
    assert.deepEqual(result.unjoined.map((c) => c.id), ['c1', 'c3', 'c4']);
  });

  it('counts every state', () => {
    const result = matchOrganisations({
      organisations: [
        { id: 101, name: 'Acme' },
        { id: 102, name: 'Beta Holdings' },
        { id: 103, name: 'Nobody' },
        { id: 104, name: 'QSM Fabrication' },
      ],
      clients,
      links: [{ clientId: 'c2', externalId: '101', matchedBy: 'person', confirmedAt: 'x' }],
    });
    assert.deepEqual(result.counts, {
      organisations: 4,
      linked: 1,
      proposed: 1,
      ambiguous: 1,
      unmatched: 1,
      missing: 0,
      unjoined: 3,
    });
  });
});

describe('acceptableProposals', () => {
  it('offers only the unambiguous ones', () => {
    const result = matchOrganisations({
      organisations: [
        { id: 101, name: 'Acme' },
        { id: 102, name: 'Beta Holdings' },
        { id: 103, name: 'Nobody' },
      ],
      clients,
    });
    const proposals = acceptableProposals(result);
    assert.equal(proposals.length, 1);
    assert.deepEqual(proposals[0], { clientId: 'c2', externalId: '101', externalName: 'Acme' });
  });

  it('cannot propose the same client twice in one batch', () => {
    // Two organisations whose names both normalise onto one client. Each
    // row is computed against the same links, so without care both would
    // propose c2 and the bulk apply would join one client to two
    // organisations.
    const result = matchOrganisations({
      organisations: [
        { id: 101, name: 'Acme' },
        { id: 102, name: 'Acme Pty Ltd' },
      ],
      clients,
    });
    const proposals = acceptableProposals(result);
    const ids = proposals.map((p) => p.clientId);
    assert.equal(new Set(ids).size, ids.length, 'a client appears at most once');
  });

  it('returns nothing for an empty result', () => {
    assert.deepEqual(acceptableProposals(null), []);
    assert.deepEqual(acceptableProposals({}), []);
  });
});

test('every state has a sentence', () => {
  for (const state of ['linked', 'proposed', 'ambiguous', 'unmatched']) {
    assert.equal(typeof sentenceFor(state), 'string');
  }
  assert.equal(sentenceFor('nonsense'), null);
});
