// One icon builder.
//
// There were three of these: docIcon in app.js for the document screen,
// toolIcon in app.js for the editor toolbar, and calloutIcon in
// markdown.js for a note or a warning. The bodies were identical apart
// from the stroke width, which was 1.5 in two of them and 1.6 in the
// third, so a toolbar icon sat beside a section icon drawn slightly
// heavier and nobody could say why.
//
// One builder, one weight. The icon tables stay where they are used,
// because what a "steps" icon looks like is the toolbar's business and
// what a "firewall" icon looks like is the document's. What changed on
// 03/12/2026 is that the drawings are Lucide's rather than ours: one
// library, exclusively, as the design brief asks.
//
// Everything is on Lucide's 24 unit grid. Size is CSS, not markup, so
// the same call gives an 18px application icon, a 16px metadata icon
// and a 24px section icon depending on the class it is given.
// currentColor throughout, so an icon is the colour of the text it sits
// with and never needs a rule of its own.

import { LUCIDE } from './lucide.js';

const NS = 'http://www.w3.org/2000/svg';

export function icon(name, className) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  // A presentation attribute, so any CSS rule beats it. That is how a
  // 16px metadata icon gets a slightly heavier stroke than a 32px
  // banner one without a second builder.
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (className) svg.setAttribute('class', className);
  // Decorative without exception. Every icon in this product sits beside
  // a word that already says what it means, so reading it out loud would
  // say everything twice.
  svg.setAttribute('aria-hidden', 'true');
  // Lucide's own markup, a build time constant in lucide.js. Never a
  // value from a person, a vendor or the database: those go through
  // textContent everywhere else in this product and still do.
  svg.innerHTML = LUCIDE[name] ?? LUCIDE.page;
  return svg;
}
