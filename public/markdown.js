import { icon } from './icons.js';

// The markup documents are written in, and the renderer that draws it.
//
// Glyn, 27/11/2026: "The rich text editor is boring. Do I need a third
// party or can we build our rich editor for images, links fonts
// headings etc. html option."
//
// Our own, and it does not store HTML. Three reasons, in the order
// they matter:
//
// 1. Storing HTML means owning a sanitiser for the highest value table
//    in the company. Documentation is pasted in from vendor portals and
//    web pages all day, and a sanitiser is a thing you are wrong about
//    once. Rendering a small markup into real DOM nodes, by
//    createElement and textContent, means there is nothing to sanitise:
//    there is no path from what somebody typed to something that runs.
// 2. The Content-Security-Policy is script-src 'self', so an editor
//    from a CDN is blocked outright, and vendoring TipTap or Quill
//    means a bundler, which this project does not have and does not
//    want.
// 3. Plain text survives. The version history is readable, a diff
//    between two versions means something, and a client report can be
//    built from it without unpicking somebody's markup.
//
// What it does NOT do, on purpose: fonts and colours. Glyn in the same
// message: "I would want my documents to always have a specific layout
// to make reading easier." Those two pull against each other and the
// layout wins. A document written here looks like every other document
// written here, and nobody is choosing Comic Sans at 2am.
//
// No dependencies. This file is the whole of it.

// --- blocks ------------------------------------------------------------------

const HEADING = /^(#{1,4})\s+(.*)$/;
const BULLET = /^[-*]\s+(?!\[[ xX]\]\s)(.*)$/;
const CHECK = /^[-*]\s+\[([ xX])\]\s+(.*)$/;
const NUMBER = /^(\d+)[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const FENCE = /^```\s*(\S*)\s*$/;
const RULE = /^(-{3,}|\*{3,})$/;
const TABLE_ROW = /^\|(.*)\|\s*$/;
const TABLE_DIVIDER = /^\|[\s:|-]+\|\s*$/;

function cells(line) {
  return line.replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim());
}

// Text to blocks. Pure data in, pure data out, so the whole of what
// this markup means can be tested without a browser.
export function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  // Checkbox items are numbered across the whole document, because
  // ticking one has to be able to find it again in the text.
  let checkIndex = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') { i += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const body = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'code', language: fence[1] || null, text: body.join('\n') });
      continue;
    }

    if (RULE.test(line.trim())) { blocks.push({ type: 'rule' }); i += 1; continue; }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      const body = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        body.push(QUOTE.exec(lines[i])[1]);
        i += 1;
      }
      const said = body.join('\n').trim();
      // A quote opens with a marker or it does not. One or two
      // characters, no new syntax family, and it is the difference
      // between "by the way", "this one bites", "this is the way that
      // works" and "do not do this".
      //
      // !! before !, or "!!never" parses as a warning about "!never".
      // + and not -, because a quote whose first line is a dash is
      // somebody putting a bullet list inside a note, which is a thing
      // people do.
      const MARKERS = [['!!', 'bad'], ['!', 'warn'], ['+', 'ok']];
      const found = MARKERS.find(([mark]) => said.startsWith(mark));
      blocks.push({
        type: 'quote',
        tone: found ? found[1] : 'note',
        text: (found ? said.slice(found[0].length) : said).trim(),
      });
      continue;
    }

    // A table needs its divider row. Without it, a line with pipes in
    // it is a line with pipes in it.
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      const header = cells(TABLE_ROW.exec(line)[1]);
      i += 2;
      const rows = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) {
        rows.push(cells(TABLE_ROW.exec(lines[i])[1]));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    if (CHECK.test(line)) {
      const items = [];
      while (i < lines.length && CHECK.test(lines[i])) {
        const [, mark, body] = CHECK.exec(lines[i]);
        items.push({ done: mark.toLowerCase() === 'x', text: body, index: checkIndex, line: i });
        checkIndex += 1;
        i += 1;
      }
      blocks.push({ type: 'checklist', items });
      continue;
    }

    if (BULLET.test(line)) {
      const items = [];
      while (i < lines.length && BULLET.test(lines[i]) && !CHECK.test(lines[i])) {
        items.push(BULLET.exec(lines[i])[1]);
        i += 1;
      }
      blocks.push({ type: 'bullets', items });
      continue;
    }

    if (NUMBER.test(line)) {
      const items = [];
      while (i < lines.length && NUMBER.test(lines[i])) {
        items.push(NUMBER.exec(lines[i])[2]);
        i += 1;
      }
      blocks.push({ type: 'steps', items });
      continue;
    }

    // Everything else is a paragraph, and it runs until a blank line
    // or something that is clearly not prose.
    const body = [];
    while (i < lines.length && lines[i].trim() !== ''
      && !HEADING.test(lines[i]) && !BULLET.test(lines[i]) && !CHECK.test(lines[i])
      && !NUMBER.test(lines[i]) && !QUOTE.test(lines[i]) && !FENCE.test(lines[i])
      && !RULE.test(lines[i].trim())) {
      body.push(lines[i]);
      i += 1;
    }
    if (body.length) blocks.push({ type: 'paragraph', text: body.join('\n') });
    else i += 1;
  }

  return blocks;
}

// --- inline ------------------------------------------------------------------
//
// Bold, italic, code and links. Deliberately four: every one of them
// earns its place in a runbook, and the fifth is where a markup starts
// growing a parser nobody can read.

// An emphasis marker has to touch the word it marks. Without that,
// "2 * 3 * 4" is italics and a technician writing about multiplication
// or a wildcard gets nonsense.
const INLINE = new RegExp([
  // Images first, or the link pattern eats one and leaves the !
  // sitting in the prose.
  '!\\[[^\\]]*\\]\\([^)\\s]+\\)',
  '\\*\\*[^\\s*](?:[^*]*[^\\s*])?\\*\\*',
  '__[^\\s_](?:[^_]*[^\\s_])?__',
  '\\*[^\\s*](?:[^*\\n]*[^\\s*])?\\*',
  '`[^`]+`',
  '\\[[^\\]]+\\]\\([^)\\s]+\\)',
].join('|'), 'g');

const IMAGE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

// A link that is not http, https or mailto is drawn as the text it
// says and nothing else. javascript: is the obvious one; data: and
// vbscript: are the ones people forget.
export function safeHref(url) {
  const value = String(url ?? '').trim();
  if (/^(https?:|mailto:)/i.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  return null;
}

export function parseInline(text) {
  const out = [];
  const source = String(text ?? '');
  let last = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > last) out.push({ type: 'text', text: source.slice(last, match.index) });
    const token = match[0];
    const image = IMAGE.exec(token);
    if (image) {
      // Only an image this application holds. The CSP is img-src
      // 'self', so an image from anywhere else would be blocked by
      // the browser and draw as a broken icon, which is a worse
      // answer than saying what it is.
      const src = image[2];
      out.push(src.startsWith('/api/documents/images/')
        ? { type: 'image', text: image[1] || 'image', href: src }
        : { type: 'text', text: `${image[1] || 'an image'} (${src}, which is not held here)` });
      last = match.index + token.length;
      continue;
    }
    const link = LINK.exec(token);
    if (link) {
      const href = safeHref(link[2]);
      out.push(href
        ? { type: 'link', text: link[1], href }
        // Said as text rather than dropped: a link somebody wrote and
        // cannot see is worse than one that does not work.
        : { type: 'text', text: `${link[1]} (${link[2]})` });
    } else if (token.startsWith('**') || token.startsWith('__')) {
      out.push({ type: 'strong', text: token.slice(2, -2) });
    } else if (token.startsWith('`')) {
      out.push({ type: 'code', text: token.slice(1, -1) });
    } else {
      out.push({ type: 'em', text: token.slice(1, -1) });
    }
    last = match.index + token.length;
  }
  if (last < source.length) out.push({ type: 'text', text: source.slice(last) });
  return out;
}

// --- about the boxes ---------------------------------------------------------
//
// They are a list of things to confirm. They are not state, and
// nothing here ticks them.
//
// Glyn, 27/11/2026: "should checklists live in documents or really in
// processes as processes are a way of working and that will link to
// documents?" In processes, and he is right. This file held a
// toggleCheck for a day and it was wrong in three ways: the tick was
// shared by every client that reads the document, nobody ever unticks
// so next month the document claims everything is done, and the only
// thing recorded was that somebody edited some text rather than that
// a job was done for a client on a date.
//
// checklist_runs has existed since migration 009 and has all three:
// a client, a snapshot of the steps as they were when the run
// started, and per item ticked_by, ticked_at, skipped_at and a skip
// reason. That is where a tick belongs. The document is the recipe.

// --- rendering ---------------------------------------------------------------
//
// Nodes, never innerHTML. This is the line that means nothing stored
// in a document can run, and it is the reason this file exists rather
// than a dependency.

function inlineInto(node, text) {
  for (const piece of parseInline(text)) {
    if (piece.type === 'image') {
      const figure = document.createElement('span');
      figure.className = 'md-image';
      const img = document.createElement('img');
      img.src = piece.href;
      // The filename is the alt text, because a screenshot with no
      // description is unreadable to anybody who cannot see it.
      img.alt = piece.text;
      img.loading = 'lazy';
      figure.append(img);
      node.append(figure);
    } else if (piece.type === 'link') {
      const a = document.createElement('a');
      a.href = piece.href;
      a.textContent = piece.text;
      a.rel = 'noopener noreferrer';
      if (/^https?:/i.test(piece.href)) a.target = '_blank';
      node.append(a);
    } else if (piece.type === 'strong') {
      const el = document.createElement('strong');
      el.textContent = piece.text;
      node.append(el);
    } else if (piece.type === 'em') {
      const el = document.createElement('em');
      el.textContent = piece.text;
      node.append(el);
    } else if (piece.type === 'code') {
      const el = document.createElement('code');
      el.textContent = piece.text;
      node.append(el);
    } else {
      node.append(document.createTextNode(piece.text));
    }
  }
  return node;
}

// Rendered in the house style, which is written down in the
// lab-builder skill as the Role Card look and is what every document
// Lindentech hands anybody already looks like.
//
// Glyn, 27/11/2026, next to a lab page built in that style: "still
// bland and hard to see how you created a lab for me yesterday and it
// breaks sections... really it is boring and not appealing to look
// at."
//
// Two levels of heading do the work, and neither is new syntax:
//
//   ##   a heading with a green rule under it, which is how the lab
//        separates the stages of a job
//   ###  a card: a panel with a bold title, which is how the lab
//        puts "Get your site octet" and "What this lab proves" into
//        boxes somebody can find again
//
// So a document gets the lab's shape by being written normally.
// Inline SVG, because the content security policy is script-src
// 'self': an icon font from a CDN is not an option, and vendoring one
// would mean a build step this project does not have. The drawings are
// Lucide's, in lucide.js, and these are the names of them.
const CALLOUT_ICONS = {
  note: 'info',
  warn: 'warn',
  ok: 'approved',
  bad: 'bad',
};

function calloutIcon(tone) {
  return icon(CALLOUT_ICONS[tone] ?? CALLOUT_ICONS.note, 'md-quote-icon');
}

// A command is there to be run, and the way somebody runs it is by
// copying it. Typing a command out of a runbook by hand is how a
// hostname gets one character wrong at 2am.
//
// No clipboard, no button: navigator.clipboard is absent on an insecure
// origin, and a button that silently does nothing is worse than no
// button. The label says what happened rather than a toast, because the
// block somebody is looking at is the block that should answer.
function copyButton(said) {
  if (!navigator.clipboard?.writeText) return document.createTextNode('');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'md-copy';
  button.textContent = 'Copy';
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(said);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Could not copy';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  });
  return button;
}

// The name at the front of a numbered step: a bold run, then the rest
// of the line. Deliberately refuses a name with a * inside it, because
// the alternative is a greedy match that swallows every bold word in
// the step and calls the lot of it a heading.
const STEP_TITLE = /^\*\*([^*]+)\*\*[ \t]*([\s\S]*)$/;

export function renderMarkdown(text) {
  const frag = document.createDocumentFragment();
  // Where the next block goes: the document, or the open card.
  let target = frag;

  for (const block of parseBlocks(text)) {
    // Four hashes: a card that starts closed. The long caveat that
    // matters twice a year goes here, instead of being left out of the
    // document because it made the page too long to read.
    if (block.type === 'heading' && block.level >= 4) {
      const fold = document.createElement('details');
      fold.className = 'md-fold';
      const summary = document.createElement('summary');
      inlineInto(summary, block.text);
      fold.append(summary);
      frag.append(fold);
      target = fold;
      continue;
    }
    if (block.type === 'heading' && block.level === 3) {
      const card = document.createElement('div');
      card.className = 'md-card';
      const title = document.createElement('div');
      title.className = 'md-card-title';
      inlineInto(title, block.text);
      card.append(title);
      frag.append(card);
      target = card;
      continue;
    }
    if (block.type === 'heading') {
      // A heading closes the card above it: a card runs to the next
      // thing that is clearly not part of it.
      target = frag;
      const el = document.createElement(`h${Math.min(block.level + 3, 6)}`);
      el.className = 'md-rule-head';
      inlineInto(el, block.text);
      frag.append(el);
      continue;
    }
    if (block.type === 'paragraph') {
      const el = document.createElement('p');
      el.className = 'md-p';
      inlineInto(el, block.text);
      target.append(el);
    } else if (block.type === 'bullets' || block.type === 'steps') {
      const el = document.createElement(block.type === 'steps' ? 'ol' : 'ul');
      el.className = 'md-list';
      for (const item of block.items) {
        const li = document.createElement('li');
        // A numbered step that opens in bold is a step with a name on
        // it, and the name goes on its own line with the instruction
        // under it. Glyn's mock-up of 03/12/2026 draws them that way
        // and it is the right way round: the names are what somebody
        // skims to find the step they are up to, and a name buried at
        // the front of a paragraph cannot be skimmed.
        //
        // Only when there is something after the name. A step that is
        // one bold line is a step, not a heading with nothing under
        // it, and it stays as it was written.
        const named = block.type === 'steps' ? STEP_TITLE.exec(item) : null;
        if (named && named[2].trim()) {
          const title = document.createElement('span');
          title.className = 'md-step-title';
          inlineInto(title, named[1].trim());
          li.append(title);
          const body = document.createElement('span');
          body.className = 'md-step-body';
          inlineInto(body, named[2].trim());
          li.append(body);
        } else {
          inlineInto(li, item);
        }
        el.append(li);
      }
      target.append(el);
    } else if (block.type === 'checklist') {
      // Drawn as a list of things to confirm, with no input element
      // anywhere in it, because nothing on a document should look
      // tickable. Ticking happens on a run of the process that points
      // at this document, where it gets a client, a person and a date.
      const el = document.createElement('ul');
      el.className = 'md-checks';
      for (const item of block.items) {
        const li = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = item.done ? 'md-box is-marked' : 'md-box';
        mark.setAttribute('aria-hidden', 'true');
        li.append(mark);
        const label = document.createElement('span');
        inlineInto(label, item.text);
        if (item.done) label.className = 'is-done';
        li.append(label);
        el.append(li);
      }
      target.append(el);
    } else if (block.type === 'quote') {
      const el = document.createElement('blockquote');
      const tone = CALLOUT_ICONS[block.tone] ? block.tone : 'note';
      el.className = tone === 'note' ? 'md-quote' : `md-quote is-${tone}`;
      el.append(calloutIcon(tone));
      const said = document.createElement('div');
      said.className = 'md-quote-text';
      inlineInto(said, block.text);
      el.append(said);
      target.append(el);
    } else if (block.type === 'code') {
      const pre = document.createElement('pre');
      pre.className = 'md-code';
      const code = document.createElement('code');
      code.textContent = block.text;
      // The button goes in first. It is floated, and a float placed
      // after a long unwrapped line of code lands on the line below it.
      pre.append(copyButton(block.text));
      pre.append(code);
      target.append(pre);
    } else if (block.type === 'rule') {
      target.append(document.createElement('hr'));
    } else if (block.type === 'table') {
      const table = document.createElement('table');
      table.className = 'md-table';
      const thead = document.createElement('thead');
      const hrow = document.createElement('tr');
      for (const cell of block.header) {
        const th = document.createElement('th');
        inlineInto(th, cell);
        hrow.append(th);
      }
      thead.append(hrow);
      table.append(thead);
      const tbody = document.createElement('tbody');
      for (const row of block.rows) {
        const tr = document.createElement('tr');
        for (const cell of row) {
          const td = document.createElement('td');
          inlineInto(td, cell);
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(tbody);
      target.append(table);
    }
  }

  return frag;
}

// --- the toolbar's half ------------------------------------------------------
//
// What each button does to the text and where the cursor lands after
// it. Pure, so the awkward cases are tested rather than discovered.

export function applyMark(text, selectionStart, selectionEnd, mark) {
  const value = String(text ?? '');
  const start = Math.max(0, Math.min(selectionStart ?? 0, value.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, value.length));
  const selected = value.slice(start, end);

  const wrap = (open, close, placeholder) => {
    const inner = selected || placeholder;
    const next = value.slice(0, start) + open + inner + close + value.slice(end);
    return { text: next, start: start + open.length, end: start + open.length + inner.length };
  };

  // Line marks work on whole lines, because that is what somebody
  // means when they press the list button with three lines selected.
  const perLine = (prefix) => {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = value.indexOf('\n', end) === -1 ? value.length : value.indexOf('\n', end);
    const chunk = value.slice(lineStart, lineEnd) || '';
    const marked = chunk.split('\n').map((line, n) => {
      const body = line.replace(/^(#{1,4}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+[.)]\s+|>\s?(?:!!|!|\+)?\s?)/, '');
      return typeof prefix === 'function' ? prefix(body, n) : prefix + body;
    }).join('\n');
    const next = value.slice(0, lineStart) + marked + value.slice(lineEnd);
    return { text: next, start: lineStart, end: lineStart + marked.length };
  };

  switch (mark) {
    case 'bold': return wrap('**', '**', 'bold');
    case 'italic': return wrap('*', '*', 'italic');
    case 'code': return wrap('`', '`', 'code');
    case 'link': return wrap('[', '](https://)', 'what it is called');
    case 'heading': return perLine('## ');
    case 'bullet': return perLine('- ');
    case 'steps': return perLine((body, n) => `${n + 1}. ${body}`);
    case 'check': return perLine('- [ ] ');
    case 'quote': return perLine('> ');
    case 'warn': return perLine('> !');
    case 'ok': return perLine('> +');
    case 'bad': return perLine('> !!');
    case 'card': return perLine('### ');
    case 'fold': return perLine('#### ');
    case 'rule': {
      const rule = '\n---\n';
      return {
        text: value.slice(0, end) + rule + value.slice(end),
        start: end + rule.length,
        end: end + rule.length,
      };
    }
    // A command on lines of its own, fenced, which is what a button
    // called Command has to produce. Backticks around a word are the
    // other thing and they are on the strip, as Exact text.
    //
    // The lines that are selected go inside the fence rather than the
    // fence going after them: what somebody has typed and then marked
    // is the command, not something to put a command underneath.
    case 'codeblock': {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = value.indexOf('\n', end) === -1 ? value.length : value.indexOf('\n', end);
      const chunk = value.slice(lineStart, lineEnd);
      const open = '```\n';
      const marked = `${open}${chunk}\n\`\`\``;
      return {
        text: value.slice(0, lineStart) + marked + value.slice(lineEnd),
        start: lineStart + open.length,
        end: lineStart + open.length + chunk.length,
      };
    }
    case 'table': {
      const table = '\n| Thing | Value |\n| --- | --- |\n|  |  |\n';
      return {
        text: value.slice(0, end) + table + value.slice(end),
        start: end + table.length,
        end: end + table.length,
      };
    }
    default: return { text: value, start, end };
  }
}
