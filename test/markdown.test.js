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
  parseBlocks,
  parseInline,
  safeHref,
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

describe('the boxes are a list, not a tally', () => {
  // Glyn, 27/11/2026: "should checklists live in documents or really
  // in processes as processes are a way of working and that will link
  // to documents?" In processes. A tick needs a client, a person and
  // a date, and checklist_runs has had all three since migration 009.
  // So the markup reads a marked box and nothing here writes one.
  test('reads a box that was written marked', () => {
    const blocks = parseBlocks('- [ ] not done\n- [x] done');
    assert.deepEqual(blocks[0].items.map((i) => i.done), [false, true]);
  });

  test('offers nothing that writes one', async () => {
    const markdown = await import('../public/markdown.js');
    // The failure this prevents is the one that shipped for a day: a
    // box on a document that ticks, shared by every client reading it,
    // that nobody ever unticks.
    assert.equal(markdown.toggleCheck, undefined);
    assert.equal(markdown.checkProgress, undefined);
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

  test('a command block fences the lines that are selected', () => {
    const out = applyMark('az webapp list', 0, 14, 'codeblock');
    assert.equal(out.text, '```\naz webapp list\n```');
    // The caret lands on the command, not on the backticks.
    assert.equal(out.text.slice(out.start, out.end), 'az webapp list');
    // And it is read back as one, rather than as a paragraph with
    // backticks in it.
    const [block] = parseBlocks(out.text);
    assert.equal(block.type, 'code');
    assert.equal(block.text, 'az webapp list');
  });

  test('a command block on an empty line is an empty one to type into', () => {
    const out = applyMark('', 0, 0, 'codeblock');
    assert.equal(out.text, '```\n\n```');
    assert.equal(out.start, 4);
    assert.equal(out.end, 4);
  });

  test('a command block leaves the lines around it alone', () => {
    const text = 'Sign in first.\naz login\nThen deploy.';
    const out = applyMark(text, 15, 23, 'codeblock');
    assert.equal(out.text, 'Sign in first.\n```\naz login\n```\nThen deploy.');
    const kinds = parseBlocks(out.text).map((b) => b.type);
    assert.deepEqual(kinds, ['paragraph', 'code', 'paragraph']);
  });

  test('Exact text is still the one that goes inside a line', () => {
    const out = applyMark('run az login now', 4, 12, 'code');
    assert.equal(out.text, 'run `az login` now');
  });

  test('a table arrives ready to fill in', () => {
    const out = applyMark('', 0, 0, 'table');
    assert.match(out.text, /\| Thing \| Value \|/);
    assert.match(out.text, /\| --- \| --- \|/);
  });
});

describe('images', () => {
  test('an image this application holds is an image', () => {
    const pieces = parseInline('Here: ![firewall rule](/api/documents/images/abc-123)');
    const image = pieces.find((p) => p.type === 'image');
    assert.equal(image.href, '/api/documents/images/abc-123');
    // The filename becomes the alt text. A screenshot with no
    // description is unreadable to anybody who cannot see it.
    assert.equal(image.text, 'firewall rule');
  });

  test('an image from anywhere else says so instead of breaking', () => {
    // img-src is 'self', so the browser would block it and draw a
    // broken icon, which answers nothing.
    const pieces = parseInline('![a diagram](https://example.com/x.png)');
    assert.ok(!pieces.some((p) => p.type === 'image'));
    assert.match(pieces.map((p) => p.text).join(''), /not held here/);
  });

  test('an image is not mistaken for a link, and takes its bang with it', () => {
    const pieces = parseInline('![x](/api/documents/images/1)');
    assert.ok(!pieces.some((p) => p.type === 'link'));
    // The failure this prevents: the link pattern matching [x](...)
    // and leaving a lonely ! in the prose.
    assert.ok(!pieces.some((p) => p.type === 'text' && p.text.includes('!')));
  });
});

// --- the two blocks the redesign added ----------------------------------------

test('a quote that opens with ! is a warning, not a note', () => {
  const [note] = parseBlocks('> Worth knowing.');
  assert.equal(note.type, 'quote');
  assert.equal(note.tone, 'note');
  assert.equal(note.text, 'Worth knowing.');

  const [warn] = parseBlocks('> !This one bites.');
  assert.equal(warn.type, 'quote');
  assert.equal(warn.tone, 'warn');
  // The marker is not part of what it says.
  assert.equal(warn.text, 'This one bites.');
});

test('a quote marks four tones, and the longest marker wins', () => {
  const tone = (text) => {
    const [block] = parseBlocks(text);
    return [block.tone, block.text];
  };
  assert.deepEqual(tone('> Worth knowing.'), ['note', 'Worth knowing.']);
  assert.deepEqual(tone('> !This one bites.'), ['warn', 'This one bites.']);
  assert.deepEqual(tone('> +Do it this way.'), ['ok', 'Do it this way.']);
  assert.deepEqual(tone('> !!Never do this.'), ['bad', 'Never do this.']);
  // !! before !, or "!!never" would parse as a warning about "!never".
  assert.deepEqual(tone('> !!!Three.'), ['bad', '!Three.']);
});

test('a dash is still a bullet inside a note, not a tone', () => {
  // Why + and not -: a quote whose first line is a dash is somebody
  // putting a list inside a note, which is a thing people do.
  const [block] = parseBlocks('> - one\n> - two');
  assert.equal(block.tone, 'note');
  assert.equal(block.text, '- one\n- two');
});

test('four hashes is a heading of its own, not three', () => {
  const blocks = parseBlocks('## Stage\n### Card\n#### Closed');
  assert.deepEqual(blocks.map((b) => b.level), [2, 3, 4]);
  assert.equal(blocks[2].text, 'Closed');
});

test('the toolbar can put the new marks on and take the old ones off', () => {
  assert.equal(applyMark('plain', 0, 0, 'warn').text, '> !plain');
  assert.equal(applyMark('plain', 0, 0, 'ok').text, '> +plain');
  assert.equal(applyMark('plain', 0, 0, 'bad').text, '> !!plain');
  assert.equal(applyMark('plain', 0, 0, 'fold').text, '#### plain');
  assert.equal(applyMark('plain', 0, 0, 'card').text, '### plain');
  // One line mark replaces another rather than stacking up.
  assert.equal(applyMark('> !careful', 0, 0, 'quote').text, '> careful');
  assert.equal(applyMark('> !!never', 0, 0, 'quote').text, '> never');
  assert.equal(applyMark('> +right', 0, 0, 'warn').text, '> !right');
  assert.equal(applyMark('#### closed', 0, 0, 'heading').text, '## closed');
  assert.equal(applyMark('', 0, 0, 'rule').text, '\n---\n');
});
