// A fetch wrapper with the auth header and normalised errors. No vendor
// SDK.
//
// Probed 25/11/2026, see docs/EASYDMARC.md. Four things in that probe
// shaped this file, and each one would have been a bug written from the
// marketing page.
//
// 1. The base URL is api2.easydmarc.com. EasyDMARC's own marketing page
//    says api.easydmarc.com/v1.0, which is wrong.
//
// 2. The token lasts 300 seconds and refresh_expires_in is documented
//    as "Always 0 - token refresh is not supported". A sync longer than
//    five minutes re-authenticates partway through, so the token is
//    fetched on demand with a skew rather than once at the start.
//
// 3. The token endpoint takes form encoded data with grant_type, which
//    the getting started guide shows and the OpenAPI document does not
//    mention at all.
//
// 4. The guide warns that some clients turn a 302 on a POST into a GET.
//    Node's built in fetch is one of those: WHATWG fetch rewrites a 302
//    POST to GET, so a redirected token request would arrive as an
//    empty GET and fail as a credentials problem. Hence redirect
//    'manual' and re-POSTing to Location ourselves.
//
// READ ONLY, and it cannot be done the Huntress way. Huntress reads are
// all GETs, so that client exposes `get` and is safe by construction.
// EasyDMARC uses POST for reads: /v1/domains/overview and every /batch
// lookup change nothing. So the guard here is an explicit allow list of
// method and path pairs, written out below. Everything else throws
// before a request is built.
//
// It matters more than usual. This API can DELETE an organisation,
// cancel a subscription, add a payment source, and mint a one time URL
// through POST /auth/magic-link that logs a user straight into a
// client's EasyDMARC tenancy.

const BASE_URL = 'https://api2.easydmarc.com';
const DEFAULT_TIMEOUT_MS = 30_000;

// 60 requests a minute per customer, the same number Huntress gives,
// plus daily limits EasyDMARC does not publish. Two requests of
// headroom because our window and theirs do not start together.
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const RATE_MARGIN = 2;

// Refreshed a minute early, so a token does not expire mid call. With a
// 300 second life that is a fifth of it, which is the right trade when
// a renewal is one cheap request.
const EXPIRY_SKEW_MS = 60_000;

const RETRY_DELAYS_MS = [5_000, 20_000];

// Every read this connector is allowed to make. A path not on this list
// cannot be requested, whatever calls in.
//
// Kept as exact strings and prefixes rather than a regular expression,
// because a regular expression is how `/v1/domains/overview` quietly
// becomes `/v1/domains/{domain}` with a DELETE next to it one day.
const ALLOWED = Object.freeze([
  { method: 'GET', path: '/v1/partners/me' },
  { method: 'GET', path: '/v1/organizations' },
  { method: 'GET', path: '/v1/domain-groups' },
  { method: 'GET', path: '/v1/domains' },
  // Kept although nothing calls it any more. On 08/12/2026 it was found
  // to answer 422 to all ten request shapes tried, while GET
  // /v1/domains answers for the same organisation, so the sync reads
  // that instead. See docs/EASYDMARC.md. It stays on the list so that
  // the day EasyDMARC say what it wants, this is a small change.
  { method: 'POST', path: '/v1/domains/overview' },
  { method: 'POST', path: '/v1/dns-lookup/dmarc/batch' },
]);

export class EasyDmarcError extends Error {
  constructor(message, { status = 502, detail = null, retryable = false } = {}) {
    super(message);
    this.name = 'EasyDmarcError';
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

function allowed(method, path) {
  return ALLOWED.some((entry) => entry.method === method && entry.path === path);
}

// Why a request was refused, from a 400 or 422 body, trimmed to a
// sentence. See the comment at the throw site for why this one response
// is read and the others are not.
const MAX_REASON = 300;

async function validationReason(response) {
  let text;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  if (!text) return null;

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return text.slice(0, MAX_REASON);
  }

  // The shapes a validation error arrives in, most specific first.
  const parts = [];
  if (typeof body?.message === 'string') parts.push(body.message);
  if (typeof body?.error === 'string') parts.push(body.error);
  if (Array.isArray(body?.errors)) {
    for (const row of body.errors.slice(0, 6)) {
      if (typeof row === 'string') parts.push(row);
      else if (row?.message) parts.push(`${row.field ?? row.path ?? ''} ${row.message}`.trim());
    }
  }
  const joined = parts.filter(Boolean).join('; ').trim();

  // A short body goes out whole. "Unprocessable Entity" is the generic
  // phrase every framework puts in `message`, and reading only that key
  // threw away the part that said which field was wrong. When the whole
  // body fits in a sentence there is nothing to be gained by picking it
  // apart, and something to lose.
  if (text.length <= MAX_REASON) return text;
  return (joined || text).slice(0, MAX_REASON);
}

export function createEasyDmarcClient(config) {
  const clientId = config?.clientId ? String(config.clientId).trim() : null;
  const clientSecret = config?.clientSecret ? String(config.clientSecret).trim() : null;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!clientId || !clientSecret) {
    throw new EasyDmarcError('EasyDMARC client id and secret are not configured', { status: 503 });
  }

  let token = null;
  let tokenExpiresAt = 0;
  let sent = [];

  async function throttle() {
    for (;;) {
      const now = Date.now();
      sent = sent.filter((at) => now - at < RATE_WINDOW_MS);
      if (sent.length < RATE_LIMIT - RATE_MARGIN) {
        sent.push(now);
        return;
      }
      await wait(RATE_WINDOW_MS - (now - sent[0]) + 250);
    }
  }

  // The token call, with the redirect handled by hand. One hop only: a
  // chain of redirects on an auth endpoint is not something to follow
  // blindly with a client secret in the body.
  async function postToken(url, body, { allowRedirect = true } = {}) {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new EasyDmarcError('Could not reach EasyDMARC', {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    if ([301, 302, 303, 307, 308].includes(response.status) && allowRedirect) {
      const location = response.headers.get('location');
      if (!location) {
        throw new EasyDmarcError('EasyDMARC redirected the token request with no destination');
      }
      const next = new URL(location, url);
      // Only within EasyDMARC. A redirect off their host carrying a
      // client secret is not a redirect worth following.
      if (next.hostname !== new URL(BASE_URL).hostname) {
        throw new EasyDmarcError('EasyDMARC redirected the token request off its own host', {
          status: 502,
          detail: next.hostname,
        });
      }
      return postToken(next.toString(), body, { allowRedirect: false });
    }
    return response;
  }

  async function fetchToken() {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }).toString();

    await throttle();
    const response = await postToken(`${BASE_URL}/auth/token`, body);

    const text = await response.text();
    if (!response.ok) {
      // Never the body wholesale: a token error can echo the request
      // back, and the request has the secret in it.
      throw new EasyDmarcError(`EasyDMARC refused the credentials (${response.status})`, {
        status: response.status === 401 || response.status === 400 ? 401 : 502,
        detail: 'check the client id and secret, and that EasyDMARC have enabled API access',
      });
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new EasyDmarcError('EasyDMARC returned a token response that is not JSON');
    }
    if (!payload.access_token) {
      throw new EasyDmarcError('EasyDMARC returned no access token');
    }

    token = payload.access_token;
    const lifetimeMs = (Number(payload.expires_in) || 300) * 1000;
    // Never negative, however short a life EasyDMARC decides to give.
    tokenExpiresAt = Date.now() + Math.max(lifetimeMs - EXPIRY_SKEW_MS, 5_000);
    return token;
  }

  async function bearer({ force = false } = {}) {
    if (!force && token && Date.now() < tokenExpiresAt) return token;
    return fetchToken();
  }

  async function request(method, path, { params = {}, body = null } = {}) {
    if (!allowed(method, path)) {
      // Thrown rather than returned, and before anything is built. A
      // write path into EasyDMARC is a separate decision, separately
      // approved, and never a convenience added while building a read.
      throw new EasyDmarcError(`${method} ${path} is not a read this connector may make`, {
        status: 403,
      });
    }

    let lastError = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await once(method, path, params, body);
      } catch (err) {
        lastError = err;
        if (!err.retryable || attempt === RETRY_DELAYS_MS.length) throw err;
        await wait(err.retryAfterMs ?? RETRY_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }

  async function once(method, path, params, body, { retryOn401 = true } = {}) {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    const accessToken = await bearer();
    await throttle();

    const headers = { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
    if (body !== null) headers['content-type'] = 'application/json';

    let response;
    try {
      response = await fetch(url.toString(), {
        method,
        headers,
        body: body === null ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new EasyDmarcError('Could not reach EasyDMARC', {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    // A five minute token can expire between the check and the call.
    // One forced refresh, then it is real.
    if (response.status === 401 && retryOn401) {
      await bearer({ force: true });
      return once(method, path, params, body, { retryOn401: false });
    }

    if (response.status === 429) {
      // EasyDMARC publishes no number for the daily limit, so the
      // header is the only thing that knows how long to wait.
      const after = Number(response.headers.get('retry-after'));
      const err = new EasyDmarcError('EasyDMARC rate limited the request', {
        status: 429, retryable: true,
      });
      if (Number.isFinite(after) && after > 0) {
        // Jitter, as their guide asks, so a fleet does not come back in
        // lockstep.
        err.retryAfterMs = after * 1000 + Math.floor(Math.random() * 1000);
      }
      throw err;
    }

    if (response.status === 403) {
      throw new EasyDmarcError('The EasyDMARC credential is not permitted to read this', {
        status: 403,
        detail: 'check that API access is enabled and the client has the right scope',
      });
    }

    if (!response.ok) {
      throw new EasyDmarcError(`EasyDMARC returned ${response.status} for ${path}`, {
        status: response.status === 404 ? 404 : 502,
        retryable: response.status >= 500,
        // A validation refusal, and only a validation refusal, carries
        // its reason out.
        //
        // The rule is never to log a vendor response wholesale, because
        // theirs carry serial numbers, public IPs, wifi keys and user
        // names. A 400 or 422 is the exception that proves it: it is the
        // vendor describing what is wrong with OUR request, so it holds
        // our field names and not their customers' data. Without it a
        // changed request shape reads as "EasyDMARC returned 422" and
        // somebody spends a day on the credential.
        //
        // Capped and only on these two codes, so a vendor that decides
        // to answer 422 with a page of domains cannot turn this into the
        // wholesale log the rule forbids. The token call never reaches
        // here: it has the secret in its body and has its own branch.
        detail: [400, 422].includes(response.status)
          ? await validationReason(response)
          : null,
      });
    }

    const text = await response.text();
    try {
      return text === '' ? null : JSON.parse(text);
    } catch {
      throw new EasyDmarcError(`EasyDMARC returned a non JSON body for ${path}`);
    }
  }

  return {
    get: (path, params) => request('GET', path, { params }),
    post: (path, body, params) => request('POST', path, { body, params }),
    baseUrl: BASE_URL,
    allowedReads: () => ALLOWED.map((a) => `${a.method} ${a.path}`),
    hasToken: () => Boolean(token),
  };
}

export const ALLOWED_READS = ALLOWED;
