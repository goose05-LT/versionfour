# Vendor logos

One file per connector provider, listed in `logos.json`:

```json
{ "halo": "halo.png", "huntress": "huntress.png", ... }
```

`integrationMark()` reads that manifest and draws the file over the
coloured initial. A vendor with no entry keeps its initial, which
looks deliberate rather than broken.

**The filename is in the manifest rather than guessed from the key**
because vendors publish what they publish. Of the six here, two are
SVG, three are PNG and NinjaOne's CDN serves nothing but AVIF whatever
you ask it for. Guessing an extension would mean three requests and
two 404s per vendor to find out.

## Where these came from, 25/11/2026

| | From | Why |
|---|---|---|
| `halo.png` | halopsa.com apple-touch-icon, 180px | no SVG published |
| `huntress.png` | extracted from huntress.com's SVG favicon | that "SVG" is a 256px PNG in a wrapper with a dark mode filter on it, which would have inverted the mark on our white tile |
| `easydmarc.png` | easydmarc.com apple-touch-icon, 180px | no SVG published |
| `ninja.avif` | NinjaOne's own favicon, 300px | their CDN content negotiates and serves AVIF only |
| `unifi.svg` | Simple Icons, Ubiquiti | CC0, single path |
| `meraki.svg` | Simple Icons, Cisco | CC0, single path. Meraki is Cisco |

The two Simple Icons marks render black on the tile and the other four
are full colour. That is each vendor's mark as they publish it, which
matters more than the set matching.

## Rules for what goes in here

**The vendor's own published mark, unaltered.** Their brand or press
page, or an openly licensed set that reproduces it. Not a redraw, not
something off an image search. Using a trademark to identify that
vendor's own integration is nominative use and is what every PSA and
RMM does; altering the mark, or using it so as to imply they endorse
VersionFour, is not.

**Self hosted, never hotlinked.** The CSP is `img-src 'self' data:`,
so a logo service would mean widening it, a key in the page, and a
third party being told which systems Lindentech runs every time
somebody opens the screen. Clearbit's free Logo API, which everybody
used for this, was sunset in December 2025 and the replacements all
need an account.

**Served through `<img>`, never inlined.** An SVG can carry script and
one inlined from our own origin would run it. Loaded as an image it
cannot. These files come from outside, so that distinction is the
whole of the security story here.

**Check an SVG before committing it.** Open it in a text editor: it
should be `<path>` and fills. Anything with a `<script>`, an
`xlink:href` to another host, a `<foreignObject>` or an `<iframe>`
does not go in. An `<image>` with a `data:` URI is not dangerous but
means it is a raster in a wrapper, so take the raster out instead:
that is what happened to the Huntress one.

**Square, or close to it.** The tile is 20px on the rail and 32px on a
catalogue card. A wide wordmark letterboxes into something unreadable,
so use the vendor's icon or monogram where they publish both.

**The tile is white in both themes** and that is deliberate. A mark
drawn for white paper vanishes on a dark background, and recolouring
somebody else's trademark to fix that is altering it. Giving it a tile
is not.

## Added 08/12/2026

| | From | Why |
|---|---|---|
| `synergy.png` | synergywholesale.com apple-touch-icon, 180px | no SVG published, and the icon is their mark rather than the wordmark, so it holds up at 20px |

## Added 09/12/2026

| | From | Why |
|---|---|---|
| `whm.png` | cpanel.net apple-touch-icon, 180px | no SVG published. The cP monogram rather than the wordmark, so it holds up at 20px |

The connector is named cPanel & WHM and wears the cPanel mark, because
that is the mark the software publishes. It is not VentraIP's: they sell
the VPS and have no API, so there is nothing of theirs here to label.

**Every integration in the catalogue now has one.** Glyn, 09/12/2026:
"remember for all integrations import the logo of the supplier for
professionalism." So a new connector is not finished until its mark is
in here and in `logos.json`, the same way it is not finished until it
has a catalogue row. The initial fallback stays because a vendor can
change their mark overnight and a broken image is worse than a letter,
not because a vendor is allowed to go without one.
