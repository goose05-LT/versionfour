# Vendor logos

One SVG per connector provider, named after the provider key:

```
halo.svg  huntress.svg  easydmarc.svg  ninja.svg  unifi.svg  meraki.svg
```

Drop a file in and the mark picks it up. There is no list to update:
`integrationMark()` asks for `/logos/<key>.svg` and falls back to the
coloured initial when the request fails, so a vendor with no file
looks deliberate rather than broken.

## Rules for what goes in here

**The vendor's own published mark, unaltered.** Their brand or press
page, not a redraw and not something pulled off an image search. Using
a trademark to identify that vendor's own integration is nominative
use and is what every PSA and RMM does; altering the mark, or using it
in a way that implies they endorse VersionFour, is not.

**Self hosted, never hotlinked.** The CSP is `img-src 'self' data:`
and a logo service would mean widening it, a key in the page, and a
third party being told which systems Lindentech uses every time
somebody opens the screen. Clearbit's free Logo API, which everybody
used for this, was sunset in December 2025; the replacements all need
an account.

**Served through `<img>`, never inlined.** An SVG can carry script,
and one inlined from our own origin would run it. Loaded as an image
it cannot. These files come from outside, so that distinction is the
whole of the security story here.

**Check the file before committing it.** Open it in a text editor: it
should be paths and fills. Anything with a `<script>`, an
`xlink:href` to another host or an embedded `<foreignObject>` does not
go in.

**Square, or close to it.** The tile is 20px on the rail and 28px in
the page heading. A wide wordmark will be letterboxed into something
unreadable; use the vendor's icon or monogram mark rather than their
full logotype where they publish both.
