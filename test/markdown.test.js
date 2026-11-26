// The markup documents are written in.
//
// Imported straight from public/: app.js is a module, so the browser
// and this test read the same file and there is no second copy to
// drift. Only the parsing is tested here, because rendering needs a
// document and the parsing is where the meaning lives.

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import {
  applyMark,
  checkProgress,
  parseBlocks,
  parseInline,
  safeHref,
  toggleCheck,
} from '../public/markdown.js';

const types = (text) => parseBlocks(text).map((b) => b.type);

describe('blocks', () => {
  test('headings, prose, bullets and steps are told apart', () => {
    const blocks = parseBlocks([
      '## Before you start',
      '',
      'You need the Veeam console and somebody to confirm the machine.',
      '',
      '- The console',
      '- The machine name',
      '',
      '1. Open the console',
      '2. Find the job',
    ].join('\n'));
    assert.deepEqual(blocks.map((b) => b.type),
      ['heading', 'paragraph', 'bullets', 'steps']);
    assert.equal(blocks[0].level, 2);
    assert.deepEqual(blocks[2].items, ['The console', 'The machine name']);
    assert.deepEqual(blocks[3].items, ['Open the console', 'Find the job']);
  });

  test('a paragraph keeps its line breaks and stops at a blank line', () => {
    const blocks = parseBlocks('one\ntwo\n\nthree');
    assert.deepEqual(blocks.map((b) => b.text), ['one\ntwo', 'three']);
  });

  test('a fence keeps everything inside it exactly as typed', () => {
    const blocks = parseBlocks('```powershell\nGet-VBRJob | Where-Object { $_.Name -eq "x" }\n```');
    assert.equal(blocks[0].type, 'code');
    assert.equal(blocks[0].language, 'powershell');
    // Including the characters that would otherwise be markup.
    assert.match(blocks[0].text, /\$_\.Name/);
  });

  test('a table needs its divider, or pipes are just pipes', () => {
    const real = parseBlocks('| Host | IP |\n| --- | --- |\n| fw01 | 10.0.0.1 |');
    assert.equal(real[0].type, 'table');
    assert.deepEqual(real[0].header, ['Host', 'IP']);
    assert.deepEqual(real[0].rows, [['fw01', '10.0.0.1']]);

    assert.deepEqual(types('| not | a table |'), ['paragraph']);
  });

  test('a checklist is not a bullet list', () => {
    const blocks = parseBlocks('- [ ] Check the job ran\n- [x] Check the restore point\n- An ordinary bullet');
    assert.deepEqual(blocks.map((b) => b.type), ['checklist', 'bullets']);
    assert.deepEqual(blocks[0].items.map((i) => i.done), [false, true]);
    assert.equal(blocks[0].items[0].text, 'Check the job ran');
  });

  test('is safe on nothing, and on something that is not text', () => {
    assert.deepEqual(parseBlocks(''), []);
    assert.deepEqual(parseBlocks(null), []);
    assert.deepEqual(parseBlocks(undefined), []);
  });
});

describe('inline', () => {
  test('bold, italic, code and links', () => {
    const pieces = parseInline('Open **Veeam**, then *find* the `job` and read [the runbook](https://example.com/x).');
    assert.deepEqual(pieces.filter((p) => p.type !== 'text').map((p) => p.type),
      ['strong', 'em', 'code', 'link']);
    assert.equal(pieces.find((p) => p.type === 'link').href, 'https://example.com/x');
  });

  test('a link that could run something is drawn as words', () => {
    // The whole reason this file exists rather than a dependency: the
    // thing stored is text, and the only way text becomes a link is
    // this function saying so.
    assert.equal(safeHref('javascript:alert(1)'), null);
    assert.equal(safeHref('data:text/html,<script>'), null);
    assert.equal(safeHref('vbscript:x'), null);
    assert.equal(safeHref('//evil.example.com'), null);
    assert.equal(safeHref('https://example.com'), 'https://example.com');
    assert.equal(safeHref('mailto:help@lindentech.com.au'), 'mailto:help@lindentech.com.au');
    assert.equal(safeHref('/clients'), '/clients');

    const pieces = parseInline('[click](javascript:alert(1))');
    assert.ok(!pieces.some((p) => p.type === 'link'));
    // Said as text rather than dropped, so nobody wonders where their
    // link went.
    assert.match(pieces.map((p) => p.text).join(''), /click/);
  });

  test('asterisks that are not markup are left alone', () => {
    const pieces = parseInline('2 * 3 * 4');
    assert.equal(pieces.length, 1);
    assert.equal(pieces[0].type, 'text');
  });
});

describe('ticking a box', () => {
  const text = '- [ ] One\n- [ ] Two\n- [x] Three';

  test('flips the one that was clicked and nothing else', () => {
    assert.equal(toggleCheck(text, 1), '- [ ] One\n- [x] Two\n- [x] Three');
    assert.equal(toggleCheck(text, 2), '- [ ] One\n- [ ] Two\n- [ ] Three');
  });

  test('an index that is not there changes nothing', () => {
    assert.equal(toggleCheck(text, 9), text);
  });

  test('counts what is done, for the line above the list', () => {
    assert.deepEqual(checkProgress(text), { done: 1, total: 3 });
    assert.deepEqual(checkProgress('no boxes here'), { done: 0, total: 0 });
  });

  test('numbers boxes across the whole section, not per list', () => {
    const two = '- [ ] a\n\nsome prose\n\n- [ ] b';
    const blocks = parseBlocks(two).filter((b) => b.type === 'checklist');
    assert.deepEqual(blocks.map((b) => b.items[0].index), [0, 1]);
    assert.equal(toggleCheck(two, 1), '- [ ] a\n\nsome prose\n\n- [x] b');
  });
});

describe('the toolbar', () => {
  test('wraps what is selected', () => {
    const out = applyMark('restore the file', 0, 7, 'bold');
    assert.equal(out.text, '**restore** the file');
    // And leaves the selection on the word, not on the asterisks.
    assert.equal(out.text.slice(out.start, out.end), 'restore');
  });

  test('with nothing selected it writes a placeholder you can type over', () => {
    const out = applyMark('', 0, 0, 'bold');
    assert.equal(out.text, '**bold**');
    assert.equal(out.text.slice(out.start, out.end), 'bold');
  });

  test('line marks work on every line of the selection', () => {
    const out = applyMark('one\ntwo\nthree', 0, 13, 'steps');
    assert.equal(out.text, '1. one\n2. two\n3. three');
  });

  test('a line mark replaces the one already there rather than stacking', () => {
    // Pressing bullet on a numbered list means "make this bullets",
    // not "- 1. one".
    assert.equal(applyMark('1. one', 0, 6, 'bullet').text, '- one');
    assert.equal(applyMark('- [ ] one', 0, 9, 'bullet').text, '- one');
    assert.equal(applyMark('## one', 0, 6, 'check').text, '- [ ] one');
  });

  test('a table arrives ready to fill in', () => {
    const out = applyMark('', 0, 0, 'table');
    assert.match(out.text, /\| Thing \| Value \|/);
    assert.match(out.text, /\| --- \| --- \|/);
  });
});
