# Fonts

Two typefaces, served from here rather than from a CDN.

**Why self hosted.** The content security policy in `src/server.js` is
`default-src 'self'` with no `font-src` of its own, so a font from
`fonts.gstatic.com` would be blocked and the policy would have to be widened
to let a third party serve a file on every page load. It also means the app
renders the same with no internet, which matters for a documentation platform
somebody opens at 2am during an outage.

**What is here.** Both are variable fonts covering weight 400 to 700 in one
file, so there is no separate file per weight.

| File | Family | Subset | Bytes |
|---|---|---|---|
| `inter-latin.woff2` | Inter | latin | 48,256 |
| `inter-latin-ext.woff2` | Inter | latin-ext | 85,068 |
| `jetbrains-mono-latin.woff2` | JetBrains Mono | latin | 31,432 |
| `jetbrains-mono-latin-ext.woff2` | JetBrains Mono | latin-ext | 11,624 |

A browser fetches a subset only when the page actually contains a character
in it, so an ordinary screen costs 48KB plus 31KB and the two `latin-ext`
files sit unread until a name with an unusual letter turns up.

**Where they came from.** Google Fonts, 02/12/2026: the `css2` API for
`Inter:wght@400..700` and `JetBrains+Mono:wght@400..700`, then the four
`fonts.gstatic.com` woff2 files it names for the `latin` and `latin-ext`
ranges. The `unicode-range` values in `public/styles.css` are copied from
that same stylesheet, so the subsets and the ranges cannot drift apart.

**Licence.** Both are SIL Open Font License 1.1, which allows this as long as
the licence travels with the files. It is in `inter-LICENSE.txt` and
`jetbrains-mono-LICENSE.txt` next to them. Neither font may be sold on its
own, and anything derived from them has to keep the same licence.

**Updating.** Fetch the same two css2 URLs, take the `latin` and `latin-ext`
woff2 for each family, and copy the new `unicode-range` lines into
`styles.css` with them. Do not hand edit a range.
