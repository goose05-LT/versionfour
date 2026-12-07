// versionfour.com.au and www are not the application.
//
// The application answers on one name. The other two are ways people
// type it, and they are sent along. This is worth a test for one
// reason: the obvious one line implementation is an open redirect.
//
//   new URL(req.originalUrl, config.publicOrigin)
//
// looks right and is right for "/clients", but a request line of
// "//elsewhere.example/" also begins with a slash, and the URL parser
// reads a leading "//" as a host. That request would be answered with
// a redirect to elsewhere.example, sent by versionfour.com.au, in a
// browser that has just been told the certificate is valid. It is the
// cheapest phishing primitive there is and it comes free with the
// tidier code.
//
// The rest of this file is the behaviour around it: what is redirected,
// what is left alone, and that the redirect is temporary, because the
// plan is for the bare domain to stop pointing here one day.

import assert from 'node:assert/strict';
import test from 'node:test';

import config, { validate } from '../src/config.js';
import { redirectAliasHosts } from '../src/server.js';

// A request and a response flat enough to read in one go. Only the
// handful of methods this middleware touches.
function run({ method = 'GET', host = 'versionfour.com.au', url = '/' } = {}) {
  const req = { method, headers: { host }, originalUrl: url };
  const out = { headers: {}, nexted: false, status: null, location: null, body: null };
  const res = {
    setHeader(name, value) { out.headers[name] = value; },
    status(code) { out.status = code; return res; },
    json(body) { out.body = body; return res; },
    redirect(code, location) { out.status = code; out.location = location; },
  };
  redirectAliasHosts(req, res, () => { out.nexted = true; });
  return out;
}

// The middleware reads the live config object, so each test says what
// the world looks like and puts it back afterwards.
function withConfig({ origin, hosts }, body) {
  const origins = config.publicOrigin;
  const redirects = config.redirectHosts;
  config.publicOrigin = origin;
  config.redirectHosts = hosts;
  try {
    body();
  } finally {
    config.publicOrigin = origins;
    config.redirectHosts = redirects;
  }
}

const SET_UP = {
  origin: 'https://app.versionfour.com.au',
  hosts: ['versionfour.com.au', 'www.versionfour.com.au'],
};

test('the bare domain is sent to the application', () => {
  withConfig(SET_UP, () => {
    const out = run({ host: 'versionfour.com.au' });
    assert.equal(out.location, 'https://app.versionfour.com.au/');
    assert.equal(out.nexted, false, 'the request carried on into the application');
  });
});

test('www is sent too', () => {
  withConfig(SET_UP, () => {
    assert.equal(
      run({ host: 'www.versionfour.com.au' }).location,
      'https://app.versionfour.com.au/',
    );
  });
});

test('the path and the query survive the trip', () => {
  withConfig(SET_UP, () => {
    const out = run({ url: '/api/clients?q=acme&page=2' });
    assert.equal(out.location, 'https://app.versionfour.com.au/api/clients?q=acme&page=2');
  });
});

test('a port on the host header does not stop the match', () => {
  withConfig(SET_UP, () => {
    assert.equal(run({ host: 'versionfour.com.au:443' }).nexted, false);
  });
});

test('the host is matched whatever case it arrives in', () => {
  withConfig(SET_UP, () => {
    assert.equal(run({ host: 'VersionFour.COM.AU' }).nexted, false);
  });
});

test('a protocol relative path cannot send anybody elsewhere', () => {
  withConfig(SET_UP, () => {
    for (const url of ['//elsewhere.example/', '//elsewhere.example', '///elsewhere.example']) {
      const out = run({ url });
      assert.equal(out.location, 'https://app.versionfour.com.au/',
        `${url} redirected off the application`);
    }
  });
});

test('a redirect is never cached as permanent', () => {
  withConfig(SET_UP, () => {
    const out = run();
    assert.equal(out.status, 302,
      'a 301 here is cached by the browser for good, and the bare domain is meant to become a marketing site');
    assert.equal(out.headers['Cache-Control'], 'no-store');
  });
});

test('the application answers on its own name', () => {
  withConfig(SET_UP, () => {
    assert.equal(run({ host: 'app.versionfour.com.au' }).nexted, true);
  });
});

test('the azurewebsites name still answers as itself', () => {
  // It is the way back in when a custom domain or its certificate
  // breaks. Bouncing it to the broken name would close the last door.
  withConfig(SET_UP, () => {
    assert.equal(run({ host: 'versionfour-lindentech.azurewebsites.net' }).nexted, true);
  });
});

test('nothing is redirected when no alias is configured', () => {
  withConfig({ origin: 'http://localhost:4040', hosts: [] }, () => {
    assert.equal(run({ host: 'versionfour.com.au' }).nexted, true);
  });
});

test('anything other than a read is refused rather than replayed', () => {
  withConfig(SET_UP, () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const out = run({ method, url: '/api/documents' });
      assert.equal(out.status, 404, `a ${method} to the bare domain was not refused`);
      assert.equal(out.location, null, `a ${method} was redirected, which replays it somewhere else`);
    }
  });
});

test('a HEAD is a read and is sent along', () => {
  withConfig(SET_UP, () => {
    assert.equal(run({ method: 'HEAD' }).status, 302);
  });
});

test('a missing host header is not a crash', () => {
  withConfig(SET_UP, () => {
    const req = { method: 'GET', headers: {}, originalUrl: '/' };
    let nexted = false;
    redirectAliasHosts(req, { setHeader() {} }, () => { nexted = true; });
    assert.equal(nexted, true);
  });
});

test('the application cannot be told to redirect to itself', () => {
  const problems = validateWith({
    publicOrigin: 'https://app.versionfour.com.au',
    redirectHosts: ['app.versionfour.com.au'],
  });
  assert.ok(
    problems.some((p) => p.includes("the application's own host")),
    'a redirect loop passed validation',
  );
});

test('a sensible list passes validation', () => {
  const problems = validateWith({
    publicOrigin: 'https://app.versionfour.com.au',
    redirectHosts: ['versionfour.com.au', 'www.versionfour.com.au'],
  });
  assert.deepEqual(problems, []);
});

// validate() reads more of the config than this test cares about, so
// the parts that are not under test are given values it accepts.
function validateWith({ publicOrigin, redirectHosts }) {
  return validate({
    isProduction: false,
    publicOrigin,
    redirectHosts,
    appSecret: null,
    encryptionKey: null,
    entra: { configured: false },
  });
}
