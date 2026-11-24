// The browser must notice a deploy.
//
// This is here because of a real afternoon. On 24/11/2026 four changes
// went to production, the boot log was clean, the files on the server
// were right, and Glyn could not see any of them. `app.js` was served
// with `Cache-Control: max-age=3600`, so his browser did not ask for it
// and would not have for another twenty minutes.
//
// There is no build step here, so no hash in the filename to break the
// cache. Revalidation is the only lever, and it is worth a test because
// the failure is invisible from the server side: every check passes,
// the deploy says it worked, and the person looking at the screen is
// told their eyes are wrong.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

test('static files are served no-cache, not for an hour', () => {
  assert.match(server, /Cache-Control'?,\s*'no-cache'/,
    'the no-cache header has gone from src/server.js');

  // The specific thing that caused it. maxAge on express.static is a
  // promise not to ask, and this app has no way to tell the browser it
  // was wrong.
  assert.doesNotMatch(server, /maxAge:\s*config\.isProduction/,
    'express.static is back to caching by time in production');
});

test('the single page app itself is revalidated too', () => {
  // index.html is served twice: by express.static for "/" and by the
  // fallback route for every client side path. Both need it, and the
  // fallback is the one easy to forget.
  const fallback = server.slice(server.indexOf('(?!\\/api\\/)'));
  assert.match(fallback.slice(0, 400), /noCache\(res\)/,
    'the SPA fallback route does not set a cache header');
});
