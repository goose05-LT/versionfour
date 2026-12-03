import assert from 'node:assert/strict';
import test from 'node:test';

import {
  normaliseBody,
  bodyForStorage,
  addSection,
  removeSection,
  addPrerequisite,
  removePrerequisite,
  setSection,
  describedness,
  reviewState,
  summarise,
  changedFields,
  describeChange,
  fileByDomain,
  coverage,
  normaliseMinutes,
  minutesInWords,
  setMinutes,
  titleForKind,
} from '../src/domain/documents.js';

const NOW = new Date('2026-11-22T10:00:00Z');

const RUNBOOK = {
  sections: [
    { key: 'what-it-is', title: 'What it is', text: 'The nightly backup job on HV01.' },
    { key: 'if-it-fails', title: 'If it fails', text: 'Check the Veeam console first.\n\nThen the repository.' },
    { key: 'escalation', title: 'Escalation', text: null },
  ],
};

test('a body that is null, a string or an array still comes back as sections', () => {
  for (const rubbish of [null, undefined, 'hello', [1, 2], 42]) {
    assert.deepEqual(normaliseBody(rubbish), { sections: [], prerequisites: [], minutes: null });
  }
});

test('prose keeps its paragraphs and loses the Word padding', () => {
  const { sections } = normaliseBody({
    sections: [{ title: 'Notes', text: 'One.   \n\n\n\nTwo.\n' }],
  });
  assert.equal(sections[0].text, 'One.\n\nTwo.');
});

test('a section with no heading still gets a key rather than colliding', () => {
  const { sections } = normaliseBody({
    sections: [{ text: 'a' }, { text: 'b' }],
  });
  assert.equal(sections.length, 2);
  assert.notEqual(sections[0].key, sections[1].key);
});

test('two sections with the same heading do not overwrite each other', () => {
  const { sections } = normaliseBody({
    sections: [{ title: 'Notes', text: 'one' }, { title: 'Notes', text: 'two' }],
  });
  assert.equal(sections.length, 2);
  assert.equal(sections[0].text, 'one');
  assert.equal(sections[1].text, 'two');
});

// An empty heading somebody added is a visible question. Dropping it on save
// means they can never come back and fill it in.
test('an empty section survives being saved', () => {
  const stored = bodyForStorage(RUNBOOK);
  assert.equal(stored.sections.length, 3);
  assert.equal(stored.sections[2].text, null);
});

test('adding a section refuses a blank heading and a duplicate', () => {
  assert.throws(() => addSection(RUNBOOK, '   '), /needs a heading/);
  assert.throws(() => addSection(RUNBOOK, 'What it is'), /already a section/);

  const added = addSection(RUNBOOK, 'Who to tell');
  assert.equal(added.sections.length, 4);
  assert.equal(added.sections[3].text, null);
});

test('editing one section leaves the others alone', () => {
  const edited = setSection(RUNBOOK, 'escalation', { text: 'Ring the TAM.' });
  assert.equal(edited.sections[2].text, 'Ring the TAM.');
  assert.equal(edited.sections[0].text, 'The nightly backup job on HV01.');
  assert.throws(() => setSection(RUNBOOK, 'nope', { text: 'x' }), /no such section/);
});

test('removing a section that is not there is a 404, not a silent no-op', () => {
  assert.throws(() => removeSection(RUNBOOK, 'nope'), /no such section/);
  assert.equal(removeSection(RUNBOOK, 'escalation').sections.length, 2);
});

test('describedness counts the empty headings, because they are the job', () => {
  const described = describedness(RUNBOOK);
  assert.equal(described.sections, 3);
  assert.equal(described.written, 2);
  assert.equal(described.empty, 1);
  assert.equal(described.explained, true);

  const blank = describedness({ sections: [{ title: 'Notes' }] });
  assert.equal(blank.explained, false);
});

// --- review ------------------------------------------------------------------

test('no review date is its own state, neither a pass nor a failure', () => {
  const state = reviewState({ reviewDue: null }, NOW);
  assert.equal(state.state, 'unset');
  assert.match(state.detail, /Nobody has said/);
});

test('overdue says by how long, and due soon is not overdue', () => {
  assert.equal(reviewState({ reviewDue: '2026-11-01' }, NOW).state, 'overdue');
  assert.match(reviewState({ reviewDue: '2026-11-01' }, NOW).label, /21 days/);
  assert.equal(reviewState({ reviewDue: '2026-12-01' }, NOW).state, 'due-soon');
  assert.equal(reviewState({ reviewDue: '2027-06-01' }, NOW).state, 'ok');
});

test('a document is worth attention when it is empty, overdue or gone quiet', () => {
  const empty = summarise({ body: { sections: [] }, source: 'hand' }, {}, NOW);
  assert.equal(empty.needsAttention, true);

  const overdue = summarise(
    { body: RUNBOOK, source: 'hand', reviewDue: '2026-01-01' }, {}, NOW,
  );
  assert.equal(overdue.needsAttention, true);

  const stale = summarise(
    { body: RUNBOOK, source: 'unifi', lastFetchedAt: '2026-01-01T00:00:00Z' },
    { systemName: 'Unifi' }, NOW,
  );
  assert.equal(stale.needsAttention, true);

  const fine = summarise(
    { body: RUNBOOK, source: 'hand', reviewDue: '2027-06-01' }, {}, NOW,
  );
  assert.equal(fine.needsAttention, false);
});

// --- history ------------------------------------------------------------------

test('a version history says what changed, not just that something did', () => {
  const before = { title: 'Backup runbook', kind: 'runbook', body: RUNBOOK };
  const after = {
    title: 'Backup runbook',
    kind: 'runbook',
    body: setSection(RUNBOOK, 'escalation', { text: 'Ring the TAM.' }),
  };
  assert.deepEqual(changedFields(before, after), ['Edited Escalation']);
});

test('added and removed sections are named', () => {
  const before = { body: RUNBOOK };
  const added = { body: addSection(RUNBOOK, 'Who to tell') };
  assert.deepEqual(changedFields(before, added), ['Added Who to tell']);

  const removed = { body: removeSection(RUNBOOK, 'escalation') };
  assert.deepEqual(changedFields(before, removed), ['Removed Escalation']);
});

test('a title and a filing change are both tracked', () => {
  const changes = changedFields(
    { title: 'Old', domainId: 'a', body: RUNBOOK },
    { title: 'New', domainId: 'b', body: RUNBOOK },
  );
  assert.deepEqual(changes, ['Title', 'Domain']);
});

// The history is where somebody goes to find out when this client
// stopped doing it the usual way, so the note names the document
// rather than saying a field changed.
test('standing in for a universal document is recorded by name', () => {
  const before = { body: RUNBOOK };
  const after = { body: RUNBOOK, insteadOfId: 'u1', insteadOfTitle: 'How to monitor backups' };
  assert.deepEqual(changedFields(before, after), ['Instead of How to monitor backups']);
  assert.deepEqual(changedFields(after, before),
    ['No longer instead of How to monitor backups']);
});

test('a document that was never an exception says nothing about it', () => {
  assert.deepEqual(changedFields({ body: RUNBOOK }, { body: RUNBOOK }), []);
});

// The dialog types the prefix for you and leaves the caret after it.
// Somebody who then pastes or types the whole title gets it twice, and
// the server used to accept that because it does start with the prefix.
test('a prefix typed twice is collapsed, not accepted', () => {
  assert.deepEqual(titleForKind('how-to', 'How to How to restore a mailbox'),
    { ok: true, title: 'How to restore a mailbox', error: null });
  assert.deepEqual(titleForKind('how-to', 'how to how to how to dance'),
    { ok: true, title: 'How to dance', error: null });
  // One prefix is the convention, not a mistake.
  assert.deepEqual(titleForKind('how-to', 'How to restore a mailbox'),
    { ok: true, title: 'How to restore a mailbox', error: null });
});

test('saving nothing says so rather than inventing a change', () => {
  assert.equal(describeChange({ body: RUNBOOK }, { body: RUNBOOK }), 'Saved with no changes');
});

test('a long change list is trimmed rather than printed in full', () => {
  const after = {
    title: 'New', kind: 'note', summary: 'x', status: 'current', body: RUNBOOK,
  };
  const described = describeChange({ title: 'Old', body: RUNBOOK }, after);
  assert.match(described, /and 1 more/);
});

// --- filing --------------------------------------------------------------------

const DOMAINS = [
  { id: 'd1', name: 'Network', position: 1 },
  { id: 'd2', name: 'Security', position: 2 },
];

test('documents group by domain in the domains own order', () => {
  const groups = fileByDomain([
    { id: '1', domainId: 'd2' },
    { id: '2', domainId: 'd1' },
  ], DOMAINS);
  assert.deepEqual(groups.map((g) => g.domainName), ['Network', 'Security']);
});

// Unfiled is a job, not an error, and hiding it is how it never gets done.
test('unfiled documents are visible and last', () => {
  const groups = fileByDomain([
    { id: '1', domainId: null },
    { id: '2', domainId: 'd1' },
  ], DOMAINS);
  assert.deepEqual(groups.map((g) => g.domainName), ['Network', 'Not filed yet']);
});

test('a domain that no longer exists does not lose its documents', () => {
  const groups = fileByDomain([{ id: '1', domainId: 'gone' }], DOMAINS);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].domainName, 'Unknown domain');
});

test('coverage counts what is empty, overdue and still a draft', () => {
  const counts = coverage([
    { body: RUNBOOK, status: 'current', reviewDue: '2027-01-01' },
    { body: { sections: [] }, status: 'draft', reviewDue: null },
    { body: RUNBOOK, status: 'current', reviewDue: '2026-01-01' },
  ], NOW);
  assert.deepEqual(counts, { total: 3, empty: 1, overdue: 1, drafts: 1 });
});

// --- the naming convention ---------------------------------------------------
//
// Glyn, 26/11/2026: "I like the idea of enforcing a naming convention.
// So if it is a how to the How to blah."

test('a how-to is called How to something, and the shift key is not the point', async () => {
  const { titleForKind } = await import('../src/domain/documents.js');

  const typed = titleForKind('how-to', 'how to restore a file from the backup');
  assert.equal(typed.ok, true);
  // Somebody typing lower case has followed the convention. Refusing
  // them over a capital letter is how a convention gets hated.
  assert.equal(typed.title, 'How to restore a file from the backup');

  const not = titleForKind('how-to', 'Restoring a file');
  assert.equal(not.ok, false);
  assert.match(not.error, /called "How to something"/);
  // It still offers the fixed title, so the screen can type it for them
  // rather than only telling them off.
  assert.equal(not.title, 'How to Restoring a file');
});

test('a reference document is named for the thing, not the task', async () => {
  const { titleForKind } = await import('../src/domain/documents.js');

  assert.equal(titleForKind('reference', 'Backup design').ok, true);

  const wrong = titleForKind('reference', 'How to back up');
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /named for the thing/);
  // Not silently renamed. Picking the wrong kind is the actual mistake
  // and renaming would hide it.
  assert.equal(wrong.title, 'How to back up');
});

test('troubleshooting carries its own prefix', async () => {
  const { titleForKind } = await import('../src/domain/documents.js');
  assert.equal(titleForKind('troubleshooting', 'Troubleshooting Outlook disconnections').ok, true);
  assert.equal(titleForKind('troubleshooting', 'Outlook keeps dropping').ok, false);
});

test('a document with no title is refused whatever its kind', async () => {
  const { titleForKind } = await import('../src/domain/documents.js');
  for (const kind of ['how-to', 'reference', 'troubleshooting', null]) {
    assert.equal(titleForKind(kind, '   ').ok, false);
  }
});

test('documents written before the convention are listed, not renamed', async () => {
  const { inConvention } = await import('../src/domain/documents.js');
  // A kind that no longer exists cannot obey a convention it predates,
  // and that is a thing to show somebody rather than to fix behind them.
  assert.equal(inConvention({ kind: 'note', title: 'Firewall' }), false);
  assert.equal(inConvention({ kind: 'how-to', title: 'Restoring a file' }), false);
  assert.equal(inConvention({ kind: 'how-to', title: 'How to restore a file' }), true);
});

test('a new document starts with headings and no Why', async () => {
  const { startingBody } = await import('../src/domain/documents.js');
  const how = startingBody('how-to').sections.map((s) => s.title);
  // Neither Prerequisites nor Overview is a heading any more. The
  // first is the Before you start list, 27/11/2026, and the second is
  // the Purpose line, 02/12/2026: both already sit above the first
  // heading, so a section for either is the same thing written twice.
  assert.deepEqual(how, ['Steps', 'Internal notes']);
  assert.ok(!how.some((t) => /overview|prerequisite/i.test(t)));
  // Glyn: "The why in documentation doesnt make sense, only in
  // standards and process."
  assert.ok(!how.some((t) => /why/i.test(t)));
  // Every heading starts empty, and an empty heading is a visible
  // question rather than a silent absence.
  assert.ok(startingBody('how-to').sections.every((s) => s.text === null));
  assert.deepEqual(startingBody('reference').sections.map((s) => s.title),
    ['Details', 'Internal notes']);
  assert.deepEqual(startingBody('troubleshooting').sections.map((s) => s.title),
    ['Symptoms', 'Checks', 'Fixes', 'Internal notes']);
  // An unknown kind still gets a page worth typing into.
  assert.ok(startingBody('nonsense').sections.length > 0);
});

test('tags are lowercased, deduplicated and capped', async () => {
  const { normaliseTags } = await import('../src/domain/documents.js');
  assert.deepEqual(normaliseTags(['Backup', 'backup', '  VEEAM  ', '']), ['backup', 'veeam']);
  // Typed as one string, which is how a person types tags.
  assert.deepEqual(normaliseTags('m365, Intune'), ['m365', 'intune']);
  assert.deepEqual(normaliseTags(null), []);
  assert.equal(normaliseTags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length, 12);
});

test('the kinds say what shape a document is, never what it is about', async () => {
  const { KINDS } = await import('../src/domain/documents.js');
  // The ten this started with mixed the two, which is why nothing filed:
  // "backup" was a kind, a technology domain and a tag at once.
  assert.deepEqual(KINDS.map((k) => k.key), ['how-to', 'troubleshooting', 'reference']);
  assert.ok(!KINDS.some((k) => ['backup', 'access', 'licensing'].includes(k.key)));
});

// --- what you need before you start ------------------------------------------

test('a prerequisite is an item on the document, not a heading full of prose', () => {
  let body = bodyForStorage({ sections: [{ title: 'Steps', text: 'Do it.' }] });
  assert.deepEqual(body.prerequisites, []);

  body = addPrerequisite(body, '  Employment Hero Payroll access  ');
  body = addPrerequisite(body, 'Xero access');
  assert.deepEqual(body.prerequisites.map((p) => p.text),
    ['Employment Hero Payroll access', 'Xero access']);
  // Keys are slugs, so removing one is not a guess about position.
  assert.deepEqual(body.prerequisites.map((p) => p.key),
    ['employment-hero-payroll-access', 'xero-access']);
  // Adding one leaves the writing alone.
  assert.equal(body.sections[0].text, 'Do it.');

  body = removePrerequisite(body, 'xero-access');
  assert.deepEqual(body.prerequisites.map((p) => p.text), ['Employment Hero Payroll access']);
});

test('a prerequisite with no words, or one already on the list, is refused', () => {
  const body = addPrerequisite(bodyForStorage({}), 'Xero access');
  assert.throws(() => addPrerequisite(body, '   '), /needs some words/);
  assert.throws(() => addPrerequisite(body, 'Xero access'), /already on the list/);
  assert.throws(() => removePrerequisite(body, 'nope'), /no such prerequisite/);
});

test('the prerequisites survive every other edit to the body', () => {
  let body = addPrerequisite(bodyForStorage({ sections: [{ title: 'Steps' }] }), 'Xero access');
  body = addSection(body, 'Internal notes');
  assert.equal(body.prerequisites.length, 1, 'adding a section kept them');
  body = setSection(body, 'steps', { text: 'One.' });
  assert.equal(body.prerequisites.length, 1, 'writing in a section kept them');
  body = removeSection(body, 'internal-notes');
  assert.equal(body.prerequisites.length, 1, 'removing a section kept them');
});

// --- how often it is read again -----------------------------------------------

test('the review period is the document, then Admin, then twelve months', async () => {
  const { reviewMonthsFor, normaliseReviewMonths, DEFAULT_REVIEW_MONTHS } =
    await import('../src/domain/documents.js');

  assert.equal(DEFAULT_REVIEW_MONTHS, 12);
  // Nobody has said anything anywhere.
  assert.equal(reviewMonthsFor({}, null), 12);
  // Admin has.
  assert.equal(reviewMonthsFor({}, 6), 6);
  // And this document says otherwise, which is the whole point of the
  // override.
  assert.equal(reviewMonthsFor({ reviewMonths: 24 }, 6), 24);

  // Null is "use whatever Admin says", and rubbish is treated the same
  // way rather than being honoured as a period.
  assert.equal(normaliseReviewMonths(null), null);
  assert.equal(normaliseReviewMonths(''), null);
  assert.equal(normaliseReviewMonths(0), null);
  assert.equal(normaliseReviewMonths(-3), null);
  assert.equal(normaliseReviewMonths(1.5), null);
  assert.equal(normaliseReviewMonths(999), null);
  assert.equal(normaliseReviewMonths('18'), 18);
});

test('a review done today is due again a whole number of months later', async () => {
  const { reviewDueFrom } = await import('../src/domain/documents.js');
  assert.equal(reviewDueFrom('2026-11-27', 12), '2027-11-27');
  assert.equal(reviewDueFrom('2026-11-27', 6), '2027-05-27');
  // Months, not 365 days, so the date of the month holds year on year
  // rather than drifting a day at a time.
  assert.equal(reviewDueFrom('2028-02-29', 12), '2029-03-01');
  // A period nobody set still produces a date rather than nothing.
  assert.equal(reviewDueFrom('2026-11-27', null), '2027-11-27');
});

// --- reviewing, as an act rather than a date ----------------------------------

test('a review that says it is still current starts the clock again', async () => {
  const { planReview } = await import('../src/domain/documents.js');

  const plan = planReview(
    { outcome: 'current', note: null },
    { months: 12, now: new Date('2026-12-02T00:00:00Z') },
  );
  assert.equal(plan.review.outcome, 'current');
  assert.equal(plan.review.note, null, 'a note is optional when nothing is wrong');
  assert.equal(plan.document.reviewDue, '2027-12-02');
  assert.equal(plan.document.status, undefined, 'saying it is fine changes nothing else');

  // The period is the document's, not a constant.
  const six = planReview({ outcome: 'current' }, { months: 6, now: new Date('2026-12-02T00:00:00Z') });
  assert.equal(six.document.reviewDue, '2027-06-02');
});

test('a review that says it needs a rewrite does NOT move the date', async () => {
  const { planReview } = await import('../src/domain/documents.js');

  const plan = planReview(
    { outcome: 'rewrite', note: 'Step 4 names a console we retired.' },
    { months: 12, now: new Date('2026-12-02T00:00:00Z') },
  );
  // This is the rule the whole thing hangs on. Saying a document is
  // wrong must not be the act that makes it look attended to.
  assert.deepEqual(plan.document, {});
  assert.equal(plan.review.note, 'Step 4 names a console we retired.');

  // And it cannot be done silently: "this is wrong" with no reason is a
  // job nobody can pick up.
  assert.throws(() => planReview({ outcome: 'rewrite' }), /say what is wrong/);
  assert.throws(() => planReview({ outcome: 'rewrite', note: '   ' }), /say what is wrong/);
});

test('retiring a document needs a reason and clears the review date', async () => {
  const { planReview } = await import('../src/domain/documents.js');

  const plan = planReview({ outcome: 'retire', reason: 'not-our-way' }, { months: 12 });
  assert.equal(plan.document.status, 'superseded');
  // No next review. A retired document in somebody's overdue list is a
  // job nobody should do.
  assert.equal(plan.document.reviewDue, null);
  assert.equal(plan.review.reason, 'not-our-way');

  assert.throws(() => planReview({ outcome: 'retire' }), /why it is being retired/);
  assert.throws(
    () => planReview({ outcome: 'retire', reason: 'because-i-say-so' }),
    /why it is being retired/,
  );
});

test('an outcome that is not one of the three is refused', async () => {
  const { planReview, REVIEW_OUTCOME_KEYS } = await import('../src/domain/documents.js');
  assert.deepEqual([...REVIEW_OUTCOME_KEYS], ['current', 'rewrite', 'retire']);
  assert.throws(() => planReview({}), /still current/);
  assert.throws(() => planReview({ outcome: 'approved' }), /still current/);
});

test('never reviewed and reviewed clean do not read the same', async () => {
  const { reviewVerdict } = await import('../src/domain/documents.js');

  const never = reviewVerdict(null);
  assert.equal(never.state, 'never');
  // Absent is not empty, and it is not a failure either.
  assert.match(never.detail, /Nobody has said/);
  assert.equal(never.tone, 'quiet');

  const clean = reviewVerdict({
    outcome: 'current', reviewedByName: 'Glyn Wilks', reviewedAt: '2026-12-02T01:00:00Z',
  });
  assert.equal(clean.state, 'current');
  assert.match(clean.detail, /Glyn Wilks/);
  assert.match(clean.detail, /2026-12-02/);

  const bad = reviewVerdict({
    outcome: 'rewrite', reviewedByName: 'Glyn Wilks', reviewedAt: '2026-12-02T01:00:00Z',
  });
  assert.equal(bad.state, 'rewrite');
  assert.equal(bad.tone, 'warn');

  const gone = reviewVerdict({
    outcome: 'retire', reason: 'obsolete', reviewedByName: 'Glyn Wilks',
    reviewedAt: '2026-12-02T01:00:00Z',
  });
  assert.equal(gone.state, 'retired');
  assert.match(gone.detail, /the thing it describes is gone/);
});

test('a review of an older version is not a review of what is on screen', async () => {
  const { reviewIsStale } = await import('../src/domain/documents.js');

  assert.equal(reviewIsStale({ documentVersion: 8 }, { version: 8 }), false);
  assert.equal(reviewIsStale({ documentVersion: 8 }, { version: 11 }), true);
  // Nothing to compare is not the same as "it has moved on".
  assert.equal(reviewIsStale(null, { version: 11 }), false);
  assert.equal(reviewIsStale({ documentVersion: null }, { version: 11 }), false);
});

// --- how long the job takes ---------------------------------------------------
//
// Typed, never counted. The reference design's "~ 5 min" on a how-to
// means how long the work takes, and no amount of reading the words
// can tell you that.

test('how long it takes is a whole number of minutes or nothing at all', () => {
  assert.equal(normaliseMinutes(null), null);
  assert.equal(normaliseMinutes(''), null);
  assert.equal(normaliseMinutes('nope'), null);
  assert.equal(normaliseMinutes(0), null);
  assert.equal(normaliseMinutes(-5), null);
  assert.equal(normaliseMinutes('25'), 25);
  assert.equal(normaliseMinutes(25.4), 25);
  // Longer than a working day and it is a project, not a document.
  assert.equal(normaliseMinutes(5000), 480);
});

test('how long it takes is said the way a person would say it', () => {
  assert.equal(minutesInWords(null), null);
  assert.equal(minutesInWords(5), 'about 5 min');
  assert.equal(minutesInWords(59), 'about 59 min');
  assert.equal(minutesInWords(60), 'about 1 hour');
  assert.equal(minutesInWords(120), 'about 2 hours');
  assert.equal(minutesInWords(90), 'about 1.5 hours');
  assert.equal(minutesInWords(100), 'about 1h 40m');
});

test('writing a section does not throw away how long the job takes', () => {
  // The mutators used to rebuild the body from two named parts, so
  // anything else on it vanished on the next keystroke. Found by
  // adding a third part.
  let body = bodyForStorage({
    sections: [{ key: 'steps', title: 'Steps', text: 'One.' }],
    prerequisites: [{ key: 'xero', text: 'Xero access' }],
    minutes: 45,
  });
  assert.equal(body.minutes, 45);

  body = setSection(body, 'steps', { text: 'One. Two.' });
  assert.equal(body.minutes, 45, 'editing a section kept it');

  body = addSection(body, 'If it fails');
  assert.equal(body.minutes, 45, 'adding a section kept it');
  assert.equal(body.prerequisites.length, 1, 'adding a section kept the prerequisites');

  body = addPrerequisite(body, 'A spare switch');
  assert.equal(body.minutes, 45, 'adding a prerequisite kept it');
  assert.equal(body.sections.length, 2, 'adding a prerequisite kept the sections');

  body = removePrerequisite(body, body.prerequisites[0].key);
  assert.equal(body.minutes, 45, 'removing a prerequisite kept it');

  body = removeSection(body, 'if-it-fails');
  assert.equal(body.minutes, 45, 'removing a section kept it');

  body = setMinutes(body, null);
  assert.equal(body.minutes, null, 'and it can be taken off deliberately');
  assert.equal(body.sections.length, 1, 'without taking the sections with it');
});

test('the history says a prerequisite and a duration changed, not "no changes"', () => {
  const before = { body: bodyForStorage({ sections: [], prerequisites: [], minutes: null }) };

  const added = { body: addPrerequisite(before.body, 'Xero access') };
  assert.deepEqual(changedFields(before, added), ['Needs Xero access first']);

  const timed = { body: setMinutes(added.body, 90) };
  assert.deepEqual(changedFields(added, timed), ['How long it takes, about 1.5 hours']);

  const untimed = { body: setMinutes(timed.body, null) };
  assert.deepEqual(changedFields(timed, untimed), ['How long it takes, taken off']);

  const dropped = { body: removePrerequisite(untimed.body, untimed.body.prerequisites[0].key) };
  assert.deepEqual(changedFields(untimed, dropped), ['No longer needs Xero access first']);
});
