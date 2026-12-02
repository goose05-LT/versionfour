# Design alignment: assessment before any code

Written 02/12/2026, against `DESIGN_SYSTEM.md`, `DESIGN_ALIGNMENT.md` and
`DOCUMENT_EDITOR_DESIGN.md` as supplied.

Glyn's answers, 02/12/2026:

- **Blue everywhere.** Green leaves the product except the VersionFour
  wordmark.
- **Shared foundation first**, then the screens.
- **Self-host Inter and JetBrains Mono.**
- Dark base: the answer came back as other text, so this assumes the
  design system's slate. One token if that is wrong.

Nothing in this document has been built. It is the assessment the
alignment brief asks for, and it waits for a yes.

---

## 1. What the platform actually is

Node 22 and Express 5, PostgreSQL through `pg` with plain SQL. Two
runtime dependencies. The front end is `public/index.html` (779 lines),
`public/app.js` (16,099), `public/styles.css` (3,074), `markdown.js` and
`theme.js`. No framework, no bundler, no build step.

The content security policy is `default-src 'self'` with `script-src
'self'` and `style-src 'self'`. Nothing loads from a CDN. Self-hosted
font files need no change to it, because `default-src` covers `font-src`.

The shell is a horizontal top nav: `header.app-header` holding the
wordmark, nine anchors (Overview, Our company, Clients, Processes,
Standards, Plans, Onboarding, Knowledge, Admin), a search box, the
identity block, a Light/Dark/System switch and Sign out. `main` takes
`24px 28px 64px` and the full width. Routing is hash based, and the nav
items are real anchors so middle click works.

Documents keep their body in a JSONB column as `{sections,
prerequisites, minutes}`. The content is our own markup, parsed by
`markdown.js`, not HTML, so there is nothing to sanitise. Images go
through `/api/documents/:id/images`. Every edit is optimistic
concurrency on a `version` column with a named entry in the history. The
review log is its own append-only table with three outcomes, and who may
review is a set of tenant roles.

942 tests pass under `node --test`, and `scripts/check.js` is a syntax
gate over 175 files. There are no CSS or DOM tests, which is the main
verification gap below.

## 2. The existing design, assessed from the code

**What is already good and should be kept.**

- One stylesheet, tokens on `:root`, and the house rule holds: three hex
  values exist outside the token block in 3,074 lines, and two of those
  are mine from this morning. The accent colour can be changed in one
  place.
- Contrast has already been reasoned about rather than guessed.
  `--brand-text` and `--on-brand` carry comments recording the measured
  ratios and why each exists.
- Dark mode is real, switchable, and applied synchronously in the head
  so the page never paints in the wrong theme first.
- Absent renders as absent, everywhere. That is worth more than any of
  the visual work below and none of it should cost us any of it.
- Table density is already better than the reference. Ours are about
  33px rows against the system's suggested 44 to 48. For sixty-four
  clients, ours wins. The brief says to retain superior patterns.

**Where it falls short of the reference.**

- The type scale is compressed and flat. `h1` is 22px, `h2` is 16px,
  body is 15px, tables are 14px. The system asks for 28 page title, 32
  document title, 22 section, 18 subheading, 14 body, 13 table. Our
  headings are too small and our body is too large, so the gap between
  a heading and a paragraph is three pixels.
- Spacing is ad hoc. `--gap: 16px`, `--radius: 10px`, `--radius-sm:
  6px`, cards at 20px, `main` at 24/28. There is no 4px scale and no
  radius ladder.
- Every card carries a shadow. The system reserves shadows for floating
  surfaces and lets the border do the work.
- `button.primary` sets `width: 100%` globally. That is right for a
  modal action row and wrong everywhere else, and it bit the document
  crumb this morning.
- The focus ring is `2px` at `1px` offset in brand green. The system
  asks for 2px at 2px offset in the accent.
- There are three separate icon factories: `docIcon` in `app.js`,
  `toolIcon` and `calloutIcon` in `markdown.js`. Three viewBoxes, two
  stroke widths.

**The dark mode fault, named.** `--brand` (#9FCF67) and `--brand-dark`
(#5B9B25) are never redefined for dark mode. Only `--brand-text` is. So
on a #0f120e page every filled button is bright lime with dark ink on
it, every link is lime, and every tint is lime mixed into charcoal. The
dark palette was written for ink, surfaces, borders and the three
semantic states, and the brand colours were left out of it. This is a
real omission, not a matter of taste, and it is the first thing to fix.

## 3. Already aligned, and needing nothing

The document screen shipped this morning already matches most of
`DOCUMENT_EDITOR_DESIGN.md`: the reading and writing split, the title
banner, the metadata strip, the purpose bubble, prerequisites with an
icon, numbered circles on procedure steps, "On this page", "Quick info",
related rows, callouts, an expandable block, tables and code. The
structure is right. It is the colour, the font and four details that are
not.

Also aligned: centralised tokens, a working theme switch, pill status
chips with semantic backgrounds, empty states that explain rather than
shrug, inline editing with autosave and version history, and no
gradients anywhere except the one banner that the document spec
explicitly allows.

## 4. The comparison

Category A is visual only. B is layout or interaction with the same
functionality underneath. C is functional or architectural and needs an
explicit yes.

| Existing screen/component | Current implementation and evidence | Proposed refinement | Functional impact | Risk | Priority | Category |
|---|---|---|---|---|---|---|
| Colour tokens | `styles.css:7-21`, `--brand #9FCF67`; 96 `var(--brand*)` uses | Rename to semantic `--accent*`, set #2563EB / #1D4ED8, keep `--brand` as an alias until the last call site moves | None | Low | 1 | A |
| Dark palette | `styles.css:65-80`; brand greens never redefined for dark | Slate base (#0B1120 page, #111827 surface, #1E293B sunk) and a dark variant for every accent token | None | Low | 1 | A |
| Typography | `--font "Segoe UI"`; h1 22, h2 16, body 15 | Self-host Inter and JetBrains Mono as woff2 in `/public`; apply the system's scale | None | Low | 2 | A |
| Spacing and radii | `--gap 16`, `--radius 10/6`, card 20, main 24/28 | 4px scale; radius 6 controls, 8 cards, 12 modals | None | Low | 2 | A |
| Focus ring | `styles.css:561-566`, 2px green at 1px offset | 2px accent at 2px offset, on every interactive element | None | Low | 2 | A |
| `button.primary` | `styles.css:587-593`, `width: 100%` globally | Width auto by default; full width kept for `.modal-actions` and `.form` | Every modal action row and the sign-in form must be checked | Medium | 3 | B |
| Buttons | padding 8/14 gives ~37px; `.small` ~27px | Explicit 36px standard, 32px compact, 28px dense; blue primary, outlined secondary, ghost icon | None | Low | 3 | A |
| Form controls | `styles.css:547-559`, `margin-bottom: 12px` baked into the element | 36px height, spacing owned by the layout not the control | Removing the baked margin reflows some forms | Medium | 3 | A |
| Tables | `th` uppercase 12px, `td` 8/10, rows ~33px | Keep the density. Add a muted header fill, keep uppercase headings | None | Low | 4 | A |
| Cards | `.card` radius 10 with a shadow on every one | Radius 8, border does the work, shadow only on floating surfaces | None | Low | 4 | A |
| Status chips | `styles.css:521-535`, pill with ok/warn/bad | Map to draft grey, review amber, approved green, expired red | None | Low | 4 | A |
| Modals | `.modal` at `styles.css:386` | Radius 12, confirm focus trap and restore | None | Low | 4 | A |
| App shell | `header.app-header`, horizontal nav of nine anchors | **Keep the top nav.** Refine spacing, active state and the search field. Do not build the suggested 240px sidebar | None if kept. Large if changed | High if changed | 5 | B, needs approval |
| Icons | Three factories, 20px viewBox, 1.5 to 1.6 stroke | One factory, 18px, stroke 1.75, Lucide-style outlines drawn by us | None | Low | 5 | A |
| Code block | `.md-code`, light sunk panel | Dark #0F172A surface, #E2E8F0 text, JetBrains Mono 13px, copy button | Copy button is new behaviour | Low | 6 | B |
| Callouts | Two tones: `>` note and `> !` warning | Four: information, tip, warning, critical. Two new marks in our markup | Existing documents unaffected | Low | 6 | B |
| Document reading width | `.doc-sheet .md { max-width: none }` | 880px canvas as the document spec asks | None | Low | 6 | A |
| Document banner | Green gradient, shipped this morning | Navy #123B80 to #1D4ED8 | None | Low | 6 | A |
| Outline position | "On this page" is in the right rail; the Add content palette is on the left | The document spec wants the outline left and properties right | **Conflicts with the layout you approved this morning** | Low | 6 | B, needs approval |
| Breadcrumb | None in the document workspace | Knowledge / domain / document, 12px muted, clickable ancestors | None | Low | 7 | B |
| Scroll-spy | Not implemented | Highlight the current section in "On this page" | None | Low | 7 | B |

Nothing in this table is category C. Nothing proposed here touches a
route, an API, the schema, a permission or an integration.

## 5. What I will not do, and why

- **React, TypeScript, Tailwind, shadcn, Radix, TanStack Table.**
  Forbidden by CLAUDE.md and there is no bundler to load them with.
- **Tiptap or any block-editor swap.** It would mean migrating every
  document body and would risk this week's review, version and
  prerequisite work for appearance. Both supplied documents say not to.
- **Lucide as a dependency.** CSP is `script-src 'self'`. The icons stay
  inline SVG, redrawn to Lucide's outline style and 18px grid, which
  gets the look without the library.
- **A 240px left sidebar**, unless you ask for it. The nine-item top nav
  works, it is anchors, and replacing it is a shell rebuild rather than
  a refinement.

## 6. Risks, assumptions and verification gaps

**Risks.**

- 96 `var(--brand*)` call sites. A mis-rename leaves white on white. The
  mitigation is to keep `--brand` as an alias pointing at the new accent
  until every site has moved, then delete it.
- Removing `width: 100%` from `button.primary` affects every modal and
  the sign-in form. Each one gets opened.
- A font change moves every metric. The title, lede and section
  textareas grow themselves from `scrollHeight`, so they will reflow.
  Visible rather than dangerous.

**Assumptions, flagged rather than buried.**

- Slate for the dark base, because the fourth answer came back as other
  text.
- The document banner goes navy. "Blue everywhere" implies it, but it is
  the one surface where the green was deliberate, so say if not.
- The wordmark keeps its green.

**Verification gaps.** There are no CSS or visual regression tests, and
`node --test` will not catch a colour that disappears. Verification will
be driving the screens and before and after screenshots at 1440x900,
1280x800 and 390x844, as the document spec asks. I have read the shared
foundation and the document screens closely. I have not opened
Processes, Standards, Plans, Onboarding, Assets or Integrations screen
by screen in this pass, so those are covered by the shared foundation
and then checked, not assessed individually here.

## 7. Order of work, once approved

1. Tokens and dark mode. The accent rename, blue, slate, semantic
   states. One commit, reversible.
2. Typography. Font files, then the scale.
3. Spacing, radii, shadows, focus.
4. Base components: buttons, forms, tables, cards, chips, modals.
5. Shell: header, nav, page header pattern.
6. Document screens: code block, callouts, reading width, banner.
7. Validation: every screen driven, screenshots at three widths, the
   full test suite, and a pass over the things that are easy to break
   quietly, which is contrast and dark mode.

Small reversible commits, in that order, so any one of them can be
backed out on its own.

## 8. The three decisions, and what I recommend

Glyn, 02/12/2026: "The top nav is getting busy and probably needs to be
grouped. But when we move to a client the lhs needs to change to reflect
the client and the sections so probably top nav right?"

That is right, and the second half of it is already built.

### The shell: keep the top nav, and group it

VersionFour already has both navigations, each doing the job it is good
at.

- `header.app-header` is the horizontal top nav: where you are in the
  product. Nine anchors, so middle click and "open in a new tab" work.
- `.client-layout { grid-template-columns: 220px minmax(0, 1fr) }` with
  `.client-nav` is a sticky left rail: where you are inside one client.
  It already has collapsible groups (The client, Account management, How
  we work, Infrastructure), per-section counts, and a current marker, and
  a count nobody has established is drawn differently from a count of
  zero.
- `readingWidth()` hides the client rail when a document opens, so the
  document screen takes the full width and brings its own columns.

Building the design system's single 240px sidebar would mean choosing
between those two jobs, and the client rail is the one that cannot move:
it is the only place the client's own sections live. So the top nav
stays.

What it does need is grouping, because the nine are not nine of the same
kind of thing. Thin separators and spacing, not dropdowns: a dropdown
hides destinations and would cost us the anchors. Proposed clusters, and
the exact cut is one array to change:

- Overview
- Clients, Onboarding
- Knowledge, Standards, Processes, Plans
- Our company, Admin

Separately and not now: **Our company** is the self client, so it could
arguably live under Clients and take the nav to eight. That changes
navigation rather than styling, so it is its own conversation.

### The outline: keep it in the right rail

The document spec puts the outline left, but it also says not to
duplicate the global sidebar and to collapse or drawer the outline if
space is tight. Here the left column is already spoken for, and only
half the time:

- In writing, the left column is the Add content palette.
- In reading, there is no left column at all.

An outline on the left would therefore have to move between the two
modes, which is worse than it sitting still. "On this page" and "Quick
info" are both *about* the document rather than *in* it, so they belong
in the same rail.

### The banner: navy

#123B80 to #1D4ED8. With blue everywhere else, a green banner is the one
combination that reads as a mistake rather than a choice, and the dark
green banner on a dark page is part of what prompted this. The wordmark
keeps the green, which is where a brand belongs.

The one argument the other way: the banner is the largest coloured
surface in the product, so if a document is ever put in front of a
client it is the only place Lindentech's colour would appear. Nothing
exports a document today, so this is a reason to revisit it later rather
than a reason to keep green now.
