import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_SECTIONS,
  pointsFromText,
  textFromPoints,
  normaliseBody,
  bodyForStorage,
  sectionIsEmpty,
  describedness,
  addSection,
  removeSection,
  setSection,
} from '../src/domain/planContent.js';

// Glyn's own example, which is what this exists for.
const EMERGENCY = {
  sections: [
    {
      key: 'included',
      title: "What's included",
      intro: 'A P1 or P2 we cannot resolve remotely and we come to site.',
      points: ['Attendance within the agreed response time', 'No call-out fee'],
    },
    {
      key: 'out-of-scope',
      title: 'Out of scope',
      intro: null,
      points: [
        'Recurring scheduled site visits',
        'Attending site to move desks or relocate equipment',
      ],
    },
  ],
};

test('the two sections every inclusion has are these two, in this order', () => {
  assert.deepEqual(DEFAULT_SECTIONS.map((s) => s.key), ['included', 'out-of-scope']);
});

test('both default sections are present even when nothing is written', () => {
  const { sections } = normaliseBody({});
  assert.equal(sections.length, 2);
  assert.ok(sections.every((s) => s.fixed));
  assert.ok(sections.every(sectionIsEmpty));
});

test('an empty out of scope is unwritten, not empty', () => {
  const only = normaliseBody({
    sections: [{ key: 'included', points: ['We come to site'] }],
  });
  const out = only.sections.find((s) => s.key === 'out-of-scope');

  assert.ok(sectionIsEmpty(out), 'it has no content');
  assert.equal(describedness(only).hasOutOfScope, false,
    'and the screen is told so, rather than drawing an empty list that reads as nothing excluded');
  assert.equal(describedness(only).hasIncluded, true);
});

test('an inclusion nobody has explained is visible as such', () => {
  assert.equal(describedness({}).explained, false);
  assert.equal(describedness(EMERGENCY).explained, true);
  assert.equal(describedness(EMERGENCY).points, 4);
  assert.equal(describedness(EMERGENCY).written, 2);
});

// --- points -----------------------------------------------------------------

test('one point per line', () => {
  const points = pointsFromText('Recurring scheduled site visits\nMoving desks\n');
  assert.deepEqual(points, ['Recurring scheduled site visits', 'Moving desks']);
});

test('bullets somebody pasted in are stripped rather than doubled', () => {
  const points = pointsFromText('- Recurring visits\n* Moving desks\n• Cabling');
  assert.deepEqual(points, ['Recurring visits', 'Moving desks', 'Cabling']);
});

test('blank lines do not become empty bullets', () => {
  assert.deepEqual(pointsFromText('One\n\n\n   \nTwo'), ['One', 'Two']);
  assert.deepEqual(pointsFromText(''), []);
  assert.deepEqual(pointsFromText('   '), []);
});

test('points round trip through the editor unchanged', () => {
  const points = ['Recurring scheduled site visits', 'Moving desks'];
  assert.deepEqual(pointsFromText(textFromPoints(points)), points);
});

test('a point is text, and stays text', () => {
  const [point] = pointsFromText('<script>alert(1)</script>');
  assert.equal(point, '<script>alert(1)</script>',
    'stored verbatim as text, because nothing here is ever rendered as markup');
});

test('a wall of lines is capped rather than stored whole', () => {
  const many = Array.from({ length: 200 }, (_, i) => `point ${i}`).join('\n');
  assert.equal(pointsFromText(many).length, 50);
});

// --- a body that is not what we expect --------------------------------------

test('a null, a string or an array body still gives the two sections', () => {
  for (const input of [null, undefined, 'nonsense', [1, 2, 3], 42]) {
    const { sections } = normaliseBody(input);
    assert.equal(sections.length, 2, `failed for ${JSON.stringify(input)}`);
  }
});

test('junk inside sections is dropped rather than trusted', () => {
  const { sections } = normaliseBody({
    sections: [null, 'nope', { key: 'included', points: [null, '', '  ', 'Real point', 7] }],
  });
  const included = sections.find((s) => s.key === 'included');
  assert.deepEqual(included.points, ['Real point']);
});

test('points given as a block of text are accepted', () => {
  const { sections } = normaliseBody({
    sections: [{ key: 'out-of-scope', points: 'Moving desks\nCabling' }],
  });
  const out = sections.find((s) => s.key === 'out-of-scope');
  assert.deepEqual(out.points, ['Moving desks', 'Cabling']);
});

// --- storage ----------------------------------------------------------------

test('what is stored carries no rendering concerns', () => {
  const stored = bodyForStorage(EMERGENCY);
  for (const section of stored.sections) {
    assert.equal(section.prompt, undefined);
    assert.equal(section.fixed, undefined);
  }
  assert.deepEqual(Object.keys(stored.sections[0]).sort(), ['intro', 'key', 'points', 'title']);
});

test('an empty section survives being saved, because it has to be fillable later', () => {
  const stored = bodyForStorage({
    sections: [
      { key: 'included', points: [] },
      { key: 'notes', title: 'Notes', points: [] },
    ],
  });
  assert.deepEqual(stored.sections.map((s) => s.key), ['included', 'out-of-scope', 'notes']);
  assert.ok(stored.sections.every((s) => s.points.length === 0));
});

// --- editing ----------------------------------------------------------------

test('a section is edited without touching the others', () => {
  const next = setSection(EMERGENCY, 'out-of-scope', {
    text: 'Recurring scheduled site visits\nMoving desks\nAfter hours cabling',
  });
  const { sections } = normaliseBody(next);
  const out = sections.find((s) => s.key === 'out-of-scope');
  const included = sections.find((s) => s.key === 'included');

  assert.equal(out.points.length, 3);
  assert.equal(included.intro, 'A P1 or P2 we cannot resolve remotely and we come to site.');
  assert.equal(included.points.length, 2);
});

test('the intro can be cleared without clearing the points', () => {
  const next = setSection(EMERGENCY, 'included', { intro: '' });
  const included = normaliseBody(next).sections.find((s) => s.key === 'included');
  assert.equal(included.intro, null);
  assert.equal(included.points.length, 2);
});

test('text: null leaves the points alone, and an empty string clears them', () => {
  const kept = setSection(EMERGENCY, 'included', { intro: 'Shorter.', text: null });
  const still = normaliseBody(kept).sections.find((s) => s.key === 'included');
  assert.equal(still.intro, 'Shorter.');
  assert.equal(still.points.length, 2);

  const cleared = setSection(EMERGENCY, 'included', { text: '' });
  const empty = normaliseBody(cleared).sections.find((s) => s.key === 'included');
  assert.equal(empty.points.length, 0);
});

test('out of scope cannot be renamed out of existence', () => {
  const next = setSection(EMERGENCY, 'out-of-scope', { title: 'Extras' });
  const out = normaliseBody(next).sections.find((s) => s.key === 'out-of-scope');
  assert.equal(out.title, 'Out of scope');
});

test('editing a section nobody has is refused rather than silently creating one', () => {
  assert.throws(() => setSection(EMERGENCY, 'nope', { text: 'x' }), /no such section/);
});

test('a custom section can be added and removed', () => {
  const withNotes = addSection(EMERGENCY, 'How we charge');
  const keys = normaliseBody(withNotes).sections.map((s) => s.key);
  assert.deepEqual(keys, ['included', 'out-of-scope', 'how-we-charge']);

  const filled = setSection(withNotes, 'how-we-charge', { text: 'Billed at the agreed rate' });
  assert.equal(normaliseBody(filled).sections.at(-1).points.length, 1);

  const without = removeSection(filled, 'how-we-charge');
  assert.deepEqual(normaliseBody(without).sections.map((s) => s.key), ['included', 'out-of-scope']);
});

test('the two that matter cannot be removed', () => {
  assert.throws(() => removeSection(EMERGENCY, 'out-of-scope'), /cannot be removed/);
  assert.throws(() => removeSection(EMERGENCY, 'included'), /cannot be removed/);
});

test('two sections cannot share a name', () => {
  const once = addSection(EMERGENCY, 'How we charge');
  assert.throws(() => addSection(once, 'How we charge'), /already a section/);
});

test('a section needs a title', () => {
  assert.throws(() => addSection(EMERGENCY, '   '), /needs a title/);
});

test('a custom section keeps its order after a round trip', () => {
  const body = addSection(addSection(EMERGENCY, 'First'), 'Second');
  const keys = normaliseBody(bodyForStorage(body)).sections.map((s) => s.key);
  assert.deepEqual(keys, ['included', 'out-of-scope', 'first', 'second']);
});
