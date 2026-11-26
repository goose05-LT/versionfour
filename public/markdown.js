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

const HEADING = /^(#{1,3})\s+(.*)$/;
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
      blocks.push({ type: 'quote', text: body.join('\n').trim() });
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
  '\\*\\*[^\\s*](?:[^*]*[^\\s*])?\\*\\*',
  '__[^\\s_](?:[^_]*[^\\s_])?__',
  '\\*[^\\s*](?:[^*\\n]*[^\\s*])?\\*',
  '`[^`]+`',
  '\\[[^\\]]+\\]\\([^)\\s]+\\)',
].join('|'), 'g');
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

// --- ticking a box -----------------------------------------------------------
//
// The nth checkbox in the text, flipped. Returns the new text, so the
// caller saves a document the same way it saves any other edit: a
// tick is an edit, it goes in the history, and it has an author.

export function toggleCheck(text, index) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  let seen = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = CHECK.exec(lines[i]);
    if (!match) continue;
    if (seen === index) {
      const done = match[1].toLowerCase() === 'x';
      lines[i] = lines[i].replace(/\[[ xX]\]/, done ? '[ ]' : '[x]');
      return lines.join('\n');
    }
    seen += 1;
  }
  return String(text ?? '');
}

// How many of the boxes are ticked, for the line above a checklist.
export function checkProgress(text) {
  let done = 0;
  let total = 0;
  for (const block of parseBlocks(text)) {
    if (block.type !== 'checklist') continue;
    for (const item of block.items) {
      total += 1;
      if (item.done) done += 1;
    }
  }
  return { done, total };
}

// --- rendering ---------------------------------------------------------------
//
// Nodes, never innerHTML. This is the line that means nothing stored
// in a document can run, and it is the reason this file exists rather
// than a dependency.

function inlineInto(node, text) {
  for (const piece of parseInline(text)) {
    if (piece.type === 'link') {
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

// onToggle is given the index of the box that was clicked. Without one
// the boxes are drawn disabled, because a checkbox that does not save
// is a lie told in a documentation platform.
export function renderMarkdown(text, { onToggle = null } = {}) {
  const frag = document.createDocumentFragment();

  for (const block of parseBlocks(text)) {
    if (block.type === 'heading') {
      // h4 and below: the document's own title is the h2 on the page
      // and the section heading is the h3, so a heading inside a
      // section starts under both. One outline per page.
      const el = document.createElement(`h${Math.min(block.level + 3, 6)}`);
      inlineInto(el, block.text);
      frag.append(el);
    } else if (block.type === 'paragraph') {
      const el = document.createElement('p');
      el.className = 'md-p';
      inlineInto(el, block.text);
      frag.append(el);
    } else if (block.type === 'bullets' || block.type === 'steps') {
      const el = document.createElement(block.type === 'steps' ? 'ol' : 'ul');
      el.className = 'md-list';
      for (const item of block.items) {
        const li = document.createElement('li');
        inlineInto(li, item);
        el.append(li);
      }
      frag.append(el);
    } else if (block.type === 'checklist') {
      const el = document.createElement('ul');
      el.className = 'md-checks';
      for (const item of block.items) {
        const li = document.createElement('li');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = item.done;
        if (onToggle) {
          box.addEventListener('change', () => onToggle(item.index));
        } else {
          box.disabled = true;
          box.title = 'Ticking is saved on the document, and this is a preview.';
        }
        li.append(box);
        const label = document.createElement('span');
        inlineInto(label, item.text);
        if (item.done) label.className = 'is-done';
        li.append(label);
        el.append(li);
      }
      frag.append(el);
    } else if (block.type === 'quote') {
      const el = document.createElement('blockquote');
      el.className = 'md-quote';
      inlineInto(el, block.text);
      frag.append(el);
    } else if (block.type === 'code') {
      const pre = document.createElement('pre');
      pre.className = 'md-code';
      const code = document.createElement('code');
      code.textContent = block.text;
      pre.append(code);
      frag.append(pre);
    } else if (block.type === 'rule') {
      frag.append(document.createElement('hr'));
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
      frag.append(table);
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
      const body = line.replace(/^(#{1,3}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+[.)]\s+|>\s?)/, '');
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
