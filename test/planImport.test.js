import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseCsv,
  readColumns,
  planImportPreview,
  planImportSteps,
  AMBIGUOUS,
} from '../src/domain/planImport.js';

// --- the parser -------------------------------------------------------------

test('a plain csv parses', () => {
  assert.deepEqual(parseCsv('a,b,c\n1,2,3'), [['a', 'b', 'c'], ['1', '2', '3']]);
});

test('quoted fields keep their commas', () => {
  assert.deepEqual(
    parseCsv('Inclusion,Core\n"Service requests: permissions, user updates",PAYG'),
    [['Inclusion', 'Core'], ['Service requests: permissions, user updates', 'PAYG']],
  );
});

test('doubled quotes and embedded newlines survive', () => {
  const [, row] = parseCsv('a,b\n"He said ""no""","line one\nline two"');
  assert.equal(row[0], 'He said "no"');
  assert.equal(row[1], 'line one\nline two');
});

test('a byte order mark does not become part of the first heading', () => {
  const [header] = parseCsv('﻿Band,Inclusion\nx,y');
  assert.equal(header[0], 'Band');
});

test('windows line endings and trailing blank lines are handled', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n\r\n'), [['a', 'b'], ['1', '2']]);
});

// --- the headings -----------------------------------------------------------

test('the band, inclusion and description columns are found by name', () => {
  const columns = readColumns(['Band', 'Inclusion', 'Description', 'MSP Core', 'MSP Complete']);
  assert.equal(columns.band.index, 0);
  assert.equal(columns.inclusion.index, 1);
  assert.equal(columns.description.index, 2);
  assert.deepEqual(columns.plans.map((p) => p.header), ['MSP Core', 'MSP Complete']);
});

test('every heading after the known ones is a plan', () => {
  const columns = readColumns(['Feature', 'Core', 'Complete', 'Complete + C&G']);
  assert.equal(columns.band, null);
  assert.equal(columns.inclusion.header, 'Feature');
  assert.equal(columns.plans.length, 3);
});

test('a blank heading is not read as a plan called nothing', () => {
  const columns = readColumns(['Inclusion', 'Core', '', '  ']);
  assert.deepEqual(columns.plans.map((p) => p.header), ['Core']);
});

// --- Lindentech's own guide -------------------------------------------------

const GUIDE = [
  'Band,Inclusion,MSP Core,MSP Complete,Complete + C&G',
  'MANAGED SERVICE,24/7 monitoring of environment health and performance,Yes,Yes,Yes',
  'HELPDESK,Incident response and recovery (non-security),PAYG,Yes,Yes',
  'HELPDESK,"Service requests: permissions, user updates, relocating computers",PAYG,Quoted,Quoted',
  'HELPDESK,Larger changes and projects,Quoted,Quoted,Quoted',
  'SECURITY: PROTECT,Multi-factor authentication on every account,Yes,Yes,Yes',
  'SECURITY: DETECT,Managed endpoint detection and response (EDR) with 24x7x365 SOC,No,Yes,Yes',
  'SECURITY: RESPOND & GOVERN,Application whitelisting (default-deny application control),No,No,Yes',
].join('\n');

const EMPTY = { plans: [], groups: [], features: [] };

test('the plan guide imports with every value read correctly', () => {
  const preview = planImportPreview(GUIDE, EMPTY);

  assert.equal(preview.ok, true);
  assert.equal(preview.counts.inclusions, 7);
  assert.equal(preview.counts.newPlans, 3);
  assert.equal(preview.counts.newBands, 5);
  assert.equal(preview.unrecognised.length, 0, 'nothing in Lindentech\'s own guide is unreadable');

  const helpdesk = preview.items.find((i) => i.name.startsWith('Incident response'));
  assert.deepEqual(helpdesk.cells.map((c) => c.included), ['payg', 'yes', 'yes']);

  const requests = preview.items.find((i) => i.name.startsWith('Service requests'));
  assert.deepEqual(requests.cells.map((c) => c.included), ['payg', 'quoted', 'quoted']);

  const whitelisting = preview.items.find((i) => i.name.startsWith('Application whitelisting'));
  assert.deepEqual(whitelisting.cells.map((c) => c.included), ['no', 'no', 'yes']);
});

test('the band on each row becomes a band', () => {
  const preview = planImportPreview(GUIDE, EMPTY);
  assert.deepEqual(preview.bands.map((b) => b.name), [
    'MANAGED SERVICE', 'HELPDESK', 'SECURITY: PROTECT', 'SECURITY: DETECT', 'SECURITY: RESPOND & GOVERN',
  ]);
  assert.ok(preview.bands.every((b) => b.isNew));
});

test('a tick character is read as included', () => {
  const preview = planImportPreview('Inclusion,Core\nMFA,✓', EMPTY);
  assert.equal(preview.items[0].cells[0].included, 'yes');
});

// --- the rule: never guess --------------------------------------------------

test('a blank cell is undecided, not a cross', () => {
  const preview = planImportPreview('Inclusion,Core,Complete\nMFA,Yes,', EMPTY);
  const [core, complete] = preview.items[0].cells;
  assert.equal(core.included, 'yes');
  assert.equal(complete.included, null);
  assert.equal(complete.decided, false);
  assert.equal(preview.counts.undecided, 1);
});

test('a value nobody recognises is listed rather than guessed', () => {
  const preview = planImportPreview('Inclusion,Core\nMFA,Sometimes\nEDR,Sometimes\nSIEM,Maybe', EMPTY);
  assert.deepEqual(preview.unrecognised, [
    { value: 'Sometimes', count: 2 },
    { value: 'Maybe', count: 1 },
  ]);
  assert.ok(preview.items.every((i) => i.cells[0].included === null));
});

test('an x is ambiguous and the preview asks rather than deciding', () => {
  const preview = planImportPreview('Inclusion,Core\nMFA,X\nEDR,x', EMPTY);
  assert.equal(preview.ambiguous, 2);
  assert.equal(preview.needsXDecision, true);
  assert.ok(preview.items.every((i) => i.cells[0].included === null));
  assert.ok(AMBIGUOUS.has('x'));
});

test('once told what x means, it is applied', () => {
  const yes = planImportPreview('Inclusion,Core\nMFA,X', EMPTY, { xMeans: 'yes' });
  assert.equal(yes.items[0].cells[0].included, 'yes');
  assert.equal(yes.needsXDecision, false);

  const no = planImportPreview('Inclusion,Core\nMFA,X', EMPTY, { xMeans: 'no' });
  assert.equal(no.items[0].cells[0].included, 'no');
});

// --- matching what is already there -----------------------------------------

const EXISTING = {
  plans: [{ id: 'p1', name: 'MSP Core' }, { id: 'p2', name: 'MSP Complete' }],
  groups: [{ id: 'g1', name: 'HELPDESK' }],
  features: [{ id: 'f1', name: 'Multi-factor authentication on every account' }],
};

test('plans, bands and inclusions already here are matched by name, not duplicated', () => {
  const preview = planImportPreview(GUIDE, EXISTING);

  const core = preview.plans.find((p) => p.name === 'MSP Core');
  assert.equal(core.planId, 'p1');
  assert.equal(core.isNew, false);

  const cg = preview.plans.find((p) => p.name === 'Complete + C&G');
  assert.equal(cg.isNew, true, 'and one the file names but the app does not have is created, not dropped');

  const helpdesk = preview.bands.find((b) => b.name === 'HELPDESK');
  assert.equal(helpdesk.groupId, 'g1');

  const mfa = preview.items.find((i) => i.name.startsWith('Multi-factor'));
  assert.equal(mfa.featureId, 'f1');
  assert.equal(mfa.isNew, false);
});

test('matching ignores case and stray spacing, because a spreadsheet will', () => {
  const preview = planImportPreview(
    'Inclusion,msp  core\nMULTI-FACTOR AUTHENTICATION ON EVERY ACCOUNT,Yes',
    EXISTING,
  );
  assert.equal(preview.plans[0].planId, 'p1');
  assert.equal(preview.items[0].featureId, 'f1');
});

// --- files that are not what we hoped ---------------------------------------

test('a file with no inclusion column is refused with the headings shown', () => {
  const preview = planImportPreview('Thing,Core\nMFA,Yes', EMPTY);
  assert.equal(preview.ok, false);
  assert.match(preview.error, /inclusion column/);
  assert.deepEqual(preview.headers, ['Thing', 'Core']);
});

test('a file with no plan columns is refused', () => {
  const preview = planImportPreview('Band,Inclusion\nx,MFA', EMPTY);
  assert.equal(preview.ok, false);
  assert.match(preview.error, /plan columns/);
});

test('an empty file is refused rather than importing nothing successfully', () => {
  assert.equal(planImportPreview('', EMPTY).ok, false);
});

test('a row with no inclusion name is skipped', () => {
  const preview = planImportPreview('Inclusion,Core\nMFA,Yes\n,Yes\n  ,Yes', EMPTY);
  assert.equal(preview.counts.inclusions, 1);
});

test('a spreadsheet heading row inside the table is not imported as an inclusion', () => {
  const csv = [
    'Band,Inclusion,Core',
    'SECURITY,SECURITY,',
    'SECURITY,MFA on every account,Yes',
  ].join('\n');
  const preview = planImportPreview(csv, EMPTY);
  assert.equal(preview.counts.inclusions, 1);
  assert.equal(preview.items[0].name, 'MFA on every account');
});

test('the line number is carried so a bad row can be found in the file', () => {
  const preview = planImportPreview('Inclusion,Core\nMFA,Yes\nEDR,Nonsense', EMPTY);
  assert.equal(preview.items[1].line, 3);
});

// --- the steps --------------------------------------------------------------

test('the apply creates bands and plans before the inclusions that need them', () => {
  const steps = planImportSteps(planImportPreview(GUIDE, EMPTY));
  const kinds = steps.map((s) => s.kind);

  assert.equal(kinds.indexOf('band') < kinds.indexOf('plan'), true);
  assert.equal(kinds.lastIndexOf('plan') < kinds.indexOf('inclusion'), true);
  assert.equal(kinds.lastIndexOf('inclusion') < kinds.lastIndexOf('cell'), true);
});

test('an undecided cell writes nothing at all', () => {
  const steps = planImportSteps(planImportPreview('Inclusion,Core,Complete\nMFA,Yes,', EMPTY));
  const cells = steps.filter((s) => s.kind === 'cell');
  assert.equal(cells.length, 1);
  assert.equal(cells[0].plan, 'Core');
});

test('an unreadable value writes nothing either', () => {
  const steps = planImportSteps(planImportPreview('Inclusion,Core\nMFA,Nonsense', EMPTY));
  assert.equal(steps.filter((s) => s.kind === 'cell').length, 0);
});

test('a refused preview has no steps', () => {
  assert.deepEqual(planImportSteps({ ok: false }), []);
  assert.deepEqual(planImportSteps(null), []);
});

test('a project column is read as out of scope and quoted', () => {
  const preview = planImportPreview(
    'Inclusion,Core,Complete\nMicrosoft 365 migration,Project,Project\nNew server,Formal quote,Project',
    { plans: [], groups: [], features: [] },
  );
  assert.equal(preview.unrecognised.length, 0);
  assert.deepEqual(preview.items[0].cells.map((c) => c.included), ['project', 'project']);
  assert.deepEqual(preview.items[1].cells.map((c) => c.included), ['project', 'project']);
});

test('quoted and project stay different things', () => {
  const preview = planImportPreview(
    'Inclusion,Core\nService request,Quoted\nMigration,Project',
    { plans: [], groups: [], features: [] },
  );
  assert.equal(preview.items[0].cells[0].included, 'quoted');
  assert.equal(preview.items[1].cells[0].included, 'project');
});

test('the words somebody would actually type for a quoted project are read', () => {
  for (const word of ['Quoted project', 'Project', 'Project work', 'Formal quote', 'SOW']) {
    const preview = planImportPreview(
      `Inclusion,Core\nThing,${word}`,
      { plans: [], groups: [], features: [] },
    );
    assert.equal(preview.items[0].cells[0].included, 'project', `failed for "${word}"`);
  }
});

test('a quoted project is still told apart from a quote', () => {
  const preview = planImportPreview(
    'Inclusion,Core\nA,Quoted\nB,Quoted project',
    { plans: [], groups: [], features: [] },
  );
  assert.equal(preview.items[0].cells[0].included, 'quoted');
  assert.equal(preview.items[1].cells[0].included, 'project');
});
