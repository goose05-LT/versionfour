// What a tenant should be given, and what it already has. Pure, so no
// database and no file system.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  FILES,
  KINDS,
  itemsForSource,
  planProvision,
  validateCatalogue,
} from '../src/domain/catalogue.js';
import { CATALOGUE } from '../src/connectors/index.js';

const catalogue = {
  technologyDomain: [{ key: 'identity', version: 1, body: { name: 'Identity' } }],
  standard: [
    { key: 'mfa', version: 1, body: { domainKey: 'identity', title: 'MFA' } },
    { key: 'ninja-patching', version: 1, requires: 'ninja', body: { domainKey: 'identity', title: 'Patching' } },
  ],
};

describe('planProvision', () => {
  it('gives a brand new tenant everything that does not wait on a connector', () => {
    const plan = planProvision({ catalogue, applied: [], sources: [] });
    assert.deepEqual(plan.toApply.map((i) => i.key), ['identity', 'mfa']);
    assert.deepEqual(plan.waiting.map((i) => i.key), ['ninja-patching']);
  });

  it('puts the domains in before the standards that name them', () => {
    // A standard naming a domain that does not exist yet cannot be
    // inserted, so the order is the whole reason KINDS exists.
    const plan = planProvision({ catalogue, applied: [] });
    assert.ok(plan.toApply.findIndex((i) => i.kind === 'technologyDomain')
      < plan.toApply.findIndex((i) => i.kind === 'standard'));
  });

  it('brings the connector items in once the connector is there', () => {
    const plan = planProvision({ catalogue, applied: [], sources: ['ninja'] });
    assert.deepEqual(plan.toApply.map((i) => i.key), ['identity', 'mfa', 'ninja-patching']);
    assert.deepEqual(plan.waiting, []);
  });

  it('does not give a tenant the same thing twice', () => {
    const plan = planProvision({
      catalogue,
      applied: [
        { kind: 'technologyDomain', catalogueKey: 'identity', version: 1 },
        { kind: 'standard', catalogueKey: 'mfa', version: 1 },
      ],
    });
    assert.deepEqual(plan.toApply, []);
    assert.equal(plan.alreadyThere.length, 2);
  });

  it('offers a newer version rather than applying it', () => {
    // Hand written beats imported. The tenant may have edited theirs.
    const moved = { ...catalogue, standard: [{ key: 'mfa', version: 3, body: { domainKey: 'identity', title: 'MFA' } }] };
    const plan = planProvision({
      catalogue: moved,
      applied: [
        { kind: 'technologyDomain', catalogueKey: 'identity', version: 1 },
        { kind: 'standard', catalogueKey: 'mfa', version: 1 },
      ],
    });
    assert.deepEqual(plan.toApply, [], 'nothing is applied');
    assert.equal(plan.outdated.length, 1);
    assert.equal(plan.outdated[0].appliedVersion, 1);
    assert.equal(plan.outdated[0].version, 3);
  });

  it('is safe to run again, which is what makes provisioning on boot safe', () => {
    const applied = planProvision({ catalogue, applied: [] }).toApply
      .map((i) => ({ kind: i.kind, catalogueKey: i.key, version: i.version }));
    const second = planProvision({ catalogue, applied });
    assert.deepEqual(second.toApply, []);
  });

  it('survives an empty catalogue', () => {
    const plan = planProvision({});
    assert.deepEqual(plan.toApply, []);
    assert.deepEqual(plan.waiting, []);
  });
});

describe('itemsForSource', () => {
  it('is what arrives when a connector is set up for the first time', () => {
    const items = itemsForSource({ catalogue, applied: [], source: 'ninja' });
    assert.deepEqual(items.map((i) => i.key), ['ninja-patching']);
  });

  it('brings nothing a second time', () => {
    const items = itemsForSource({
      catalogue,
      applied: [{ kind: 'standard', catalogueKey: 'ninja-patching', version: 1 }],
      source: 'ninja',
    });
    assert.deepEqual(items, []);
  });

  it('brings nothing for a connector nothing is written for', () => {
    assert.deepEqual(itemsForSource({ catalogue, applied: [], source: 'meraki' }), []);
    assert.deepEqual(itemsForSource({ catalogue, applied: [] }), []);
  });
});

describe('validateCatalogue', () => {
  it('passes a good one', () => {
    assert.deepEqual(validateCatalogue(catalogue), []);
  });

  it('catches a standard naming a domain that is not there', () => {
    // Otherwise it fails at the insert, by which point half a tenant
    // is furnished.
    const bad = { ...catalogue, standard: [{ key: 'x', version: 1, body: { domainKey: 'nope', title: 'X' } }] };
    assert.match(validateCatalogue(bad)[0], /which the catalogue does not have/);
  });

  it('catches two items with one key', () => {
    const bad = { technologyDomain: [{ key: 'a', body: {} }, { key: 'a', body: {} }] };
    assert.match(validateCatalogue(bad)[0], /two items keyed a/);
  });

  it('catches an item with no key or no body', () => {
    assert.match(validateCatalogue({ system: [{ body: {} }] })[0], /no key/);
    assert.match(validateCatalogue({ system: [{ key: 'a' }] })[0], /no body/);
  });

  it('catches a document with nothing in it', () => {
    // A document with no sections is a title. It would be provisioned
    // looking like knowledge and open empty, which is worse than not
    // being there: absent is not empty.
    const noSections = { document: [{ key: 'd', version: 1, body: { title: 'D' } }] };
    assert.match(validateCatalogue(noSections)[0], /no sections/);

    const empty = { document: [{ key: 'd', version: 1, body: { title: 'D', sections: [] } }] };
    assert.match(validateCatalogue(empty)[0], /no sections/);

    const noTitle = { document: [{ key: 'd', version: 1, body: { sections: [{ title: 'a' }] } }] };
    assert.match(validateCatalogue(noTitle)[0], /no title/);
  });

  it('catches a document filed under a domain that is not there', () => {
    const bad = {
      ...catalogue,
      document: [{ key: 'd', version: 1, body: { title: 'D', domainKey: 'nope', sections: [{ title: 'a' }] } }],
    };
    assert.match(validateCatalogue(bad)[0], /which the catalogue does not have/);
  });

  it('catches a version that is not a whole number', () => {
    assert.match(validateCatalogue({ system: [{ key: 'a', version: 1.5, body: {} }] })[0], /whole number/);
  });
});

// The catalogue that actually ships. If this fails, a new tenant
// would come up half furnished, which is the thing the whole exercise
// is for.
describe('the catalogue in the repository', () => {
  const dir = path.join(process.cwd(), 'catalogue');

  it('has a file for every kind', () => {
    for (const kind of KINDS) {
      assert.ok(fs.existsSync(path.join(dir, FILES[kind])), `${FILES[kind]} is missing`);
    }
  });

  it('is valid', () => {
    const loaded = {};
    for (const kind of KINDS) {
      loaded[kind] = JSON.parse(fs.readFileSync(path.join(dir, FILES[kind]), 'utf8'));
    }
    assert.deepEqual(validateCatalogue(loaded), []);
  });

  it('still carries what the migrations used to seed', () => {
    const standards = JSON.parse(fs.readFileSync(path.join(dir, 'standards.json'), 'utf8'));
    const domains = JSON.parse(fs.readFileSync(path.join(dir, 'technologyDomains.json'), 'utf8'));
    // The numbers migrations 010 and 011 put in. A catalogue that
    // quietly lost half of them would furnish a tenant and look fine.
    assert.equal(domains.length, 14);
    assert.equal(standards.length, 31);
  });

  it('has the setup knowledge for every connector somebody can configure', () => {
    // Glyn's ask: add NinjaRMM and the knowledge for setting it up is
    // already here. A connector with no setup process is one somebody
    // has to work out from the screen.
    const processes = JSON.parse(fs.readFileSync(path.join(dir, 'processes.json'), 'utf8'));
    const keys = new Set(processes.map((p) => p.key));
    for (const provider of ['halopsa', 'huntress', 'easydmarc']) {
      assert.ok(keys.has('connect-' + provider), 'no setup process for ' + provider);
    }
  });

  it('only waits on connectors that exist', () => {
    // A requires naming a provider nothing can configure is an item
    // that waits forever, and waiting forever is indistinguishable on
    // the screen from waiting for something about to be connected.
    const providers = new Set(CATALOGUE.map((entry) => entry.provider));
    for (const kind of KINDS) {
      const items = JSON.parse(fs.readFileSync(path.join(dir, FILES[kind]), 'utf8'));
      for (const item of items) {
        if (!item.requires) continue;
        assert.ok(providers.has(item.requires), `${kind} ${item.key} waits on ${item.requires}, which is not a connector`);
      }
    }
  });

  it('does not make a setup guide wait for the thing it sets up', () => {
    // A guide to connecting Huntress that only arrives once Huntress
    // is connected is a guide nobody can use. requires is for what
    // only makes sense once you have the system, such as a review
    // process, not for how to get it.
    const processes = JSON.parse(fs.readFileSync(path.join(dir, 'processes.json'), 'utf8'));
    for (const item of processes) {
      if (!item.key.startsWith('connect-')) continue;
      assert.equal(item.requires, undefined, item.key + ' waits for a connector it explains how to connect');
    }
  });
});

test('every kind has a file and every file has a kind', () => {
  assert.deepEqual(Object.keys(FILES).sort(), [...KINDS].sort());
});
