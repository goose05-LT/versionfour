import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SUBJECTS,
  KINDS,
  cleanUrl,
  validateLink,
  describeLink,
  groupLinks,
  describeCoverage,
} from '../src/domain/links.js';

test('a link that points nowhere is refused, by kind', () => {
  // The whole value of writing a link down is that somebody at 2am trusts
  // it. One that goes nowhere is worse than none.
  for (const [data, why] of [
    [{ kind: 'kb', label: 'A thing' }, 'kb with no address'],
    [{ kind: 'url', label: 'A thing' }, 'url with no address'],
    [{ kind: 'process', label: 'A thing' }, 'process with no process'],
    [{ kind: 'standard', label: 'A thing' }, 'standard with no standard'],
    [{ kind: 'document', label: 'A thing' }, 'document with neither'],
    [{ kind: 'system', label: 'A thing' }, 'system with neither'],
  ]) {
    const result = validateLink('system', data);
    assert.equal(result.ok, false, why);
    assert.ok(result.error.length > 10, why);
  }
});

test('a link needs a label in our words', () => {
  const result = validateLink('system', { kind: 'kb', url: 'https://halo.example/kb/1' });
  assert.equal(result.ok, false);
  assert.match(result.error, /label/);
});

test('a document link is happy with either the document or an address', () => {
  assert.equal(validateLink('system', {
    kind: 'document', label: 'The runbook', documentId: 'd1',
  }).ok, true);
  assert.equal(validateLink('system', {
    kind: 'document', label: 'The runbook', url: 'https://example.com/d',
  }).ok, true);
});

test('a system link is happy with either the system or an address', () => {
  // The system record is the better of the two: it cannot go stale when
  // somebody changes the system's address, and it can name a system that
  // has no address at all. An address is still allowed, for something
  // that is not in the systems list.
  assert.equal(validateLink('document', {
    kind: 'system', label: 'What we use it for', systemId: 'sys1',
  }).ok, true);
  assert.equal(validateLink('document', {
    kind: 'system', label: 'What we use it for', url: 'https://ninja.example',
  }).ok, true);
});

test('only http and https are let through', () => {
  // A technician clicks this assuming the application checked.
  assert.equal(cleanUrl('javascript:alert(1)'), null);
  assert.equal(cleanUrl('file:///etc/passwd'), null);
  assert.equal(cleanUrl('data:text/html,<script>'), null);
  assert.equal(cleanUrl('not a url at all'), null);
  assert.equal(cleanUrl('  '), null);
  assert.equal(cleanUrl(null), null);
  assert.ok(cleanUrl('https://halo.example/kb/1').startsWith('https://'));
  assert.ok(cleanUrl(' http://halo.example/kb/1 ').startsWith('http://'));
});

test('a rubbish address is refused rather than stored and rendered', () => {
  const result = validateLink('system', {
    kind: 'kb', label: 'Sneaky', url: 'javascript:alert(1)',
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /http/);
});

test('the shape that gets stored is built from the rules, not from the request', () => {
  // A process link that also carried a standardId would be two answers to
  // a question with one.
  const result = validateLink('system', {
    kind: 'kb',
    label: 'How we use it',
    url: 'https://halo.example/kb/7',
    processTemplateId: 'sneaky',
    standardId: 'sneaky',
    documentId: 'sneaky',
  });
  assert.equal(result.ok, true);
  assert.equal(result.link.processTemplateId, null);
  assert.equal(result.link.standardId, null);
  assert.equal(result.link.documentId, null);
});

test('a systemId on a kind that is not a system is dropped', () => {
  const result = validateLink('document', {
    kind: 'standard', label: 'The standard', standardId: 's1', systemId: 'sneaky',
  });
  assert.equal(result.ok, true);
  assert.equal(result.link.systemId, null);
});

test('a subject nothing can hang off is refused', () => {
  assert.equal(validateLink('banana', { kind: 'url', label: 'x', url: 'https://a.example' }).ok, false);
  for (const subject of SUBJECTS) {
    assert.equal(validateLink(subject, { kind: 'url', label: 'x', url: 'https://a.example' }).ok, true);
  }
});

test('a link is described by what it points at, never by a bare address', () => {
  assert.equal(describeLink({ label: 'How we patch', processName: 'Monthly patching' }),
    'How we patch (Monthly patching)');
  assert.equal(describeLink({ label: 'The article', url: 'https://halo.example/kb/7' }),
    'The article (halo.example)');
  assert.equal(describeLink({ label: 'What we use it for', systemName: 'NinjaRMM' }),
    'What we use it for (NinjaRMM)');
  assert.equal(describeLink({ label: 'Just a label' }), 'Just a label');
});

test('links are drawn in a stable order, inside before outside', () => {
  const order = groupLinks([
    { kind: 'url', label: 'Z' },
    { kind: 'kb', label: 'A' },
    { kind: 'system', label: 'S' },
    { kind: 'process', label: 'M' },
    { kind: 'document', label: 'D' },
    { kind: 'standard', label: 'B' },
  ]).map((l) => l.kind);
  assert.deepEqual(order, ['process', 'standard', 'document', 'kb', 'system', 'url']);
});

test('nothing written down says so rather than counting to zero', () => {
  assert.match(describeCoverage([]), /Nothing says how/);
  assert.match(describeCoverage([{ kind: 'process', label: 'A' }]), /1 link, 1 of them to something in here/);
  // A system we hold a record for is in here. A system typed as an
  // address is not, and the sentence must not claim otherwise.
  assert.match(describeCoverage([{ kind: 'system', label: 'A', systemId: 's1' }]),
    /1 of them to something in here/);
  assert.match(describeCoverage([{ kind: 'system', label: 'A', url: 'https://a.example' }]),
    /0 of them to something in here/);
});

test('every kind in the list can actually be built', () => {
  // The picker is drawn from KINDS, so a kind nobody can satisfy would be
  // an option that always fails.
  const sample = {
    process: { processTemplateId: 'p1' },
    standard: { standardId: 's1' },
    document: { documentId: 'd1' },
    kb: { url: 'https://a.example' },
    system: { systemId: 'sys1' },
    url: { url: 'https://a.example' },
  };
  for (const spec of KINDS) {
    const result = validateLink('system', { kind: spec.key, label: 'x', ...sample[spec.key] });
    assert.equal(result.ok, true, `${spec.key} could not be built`);
  }
});
