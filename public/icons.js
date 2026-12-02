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
// what a "firewall" icon looks like is the document's.
//
// Everything is on a 20 unit grid and rendered at 18px, which is the
// size the supplied design system asks for and the size the CSS already
// used. currentColor throughout, so an icon is the colour of the text it
// sits with and never needs a rule of its own.

const NS = 'http://www.w3.org/2000/svg';

export function icon(d, className) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  if (className) svg.setAttribute('class', className);
  // Decorative without exception. Every icon in this product sits beside
  // a word that already says what it means, so reading it out loud would
  // say everything twice.
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
