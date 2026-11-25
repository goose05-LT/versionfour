// A fetch wrapper with the auth header and normalised errors. No vendor
// SDK.
//
// Huntress is HTTP basic: base64 of "<api key>:<api secret>". The key is
// generated at <subdomain>.huntress.io.
//
// This client exposes `get` and nothing else, and it is the only thing
// the connector is given. The published Huntress API also carries
// DELETE /v1/accounts/{id} and POST /v1/agents/{id}/isolation, which
// pulls a machine off the network. VersionFour documents infrastructure
// and does not change it, so there is no code path here that could send
// either, by accident or by a later edit that forgot.

// The number that shapes everything else: 60 requests per minute per API
// account, on a sliding window. Exceeding it is a 429.
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
// Headroom, because our window and theirs do not start at the same
// instant and the last request of our minute can be the sixty first of
// theirs.
const RATE_MARGIN = 2;

const DEFAULT_TIMEOUT_MS = 30_000;
// A 429 here means the window maths was wrong rather than that Huntress
// is busy, so the first wait is long enough for a window to clear.
const RETRY_DELAYS_MS = [5_000, 20_000];

// Maximum the API accepts. Asking for more is a 400.
export const MAX_PAGE_SIZE = 500;

export class HuntressError extends Error {
  constructor(message, { status = 502, detail = null, retryable = false } = {}) {
    super(message);
    this.name = 'HuntressError';
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

export function createHuntressClient(config) {
  const apiKey = config?.apiKey ? String(config.apiKey).trim() : null;
  const apiSecret = config?.apiSecret ? String(config.apiSecret).trim() : null;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = 'https://api.huntress.io';

  if (!apiKey || !apiSecret) {
    throw new HuntressError('Huntress API key and secret are not configured', { status: 503 });
  }

  const authorization = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;

  // The sliding window, held per client instance. A coverage sync makes
  // one request per joined client, so without this a hundred clients is
  // a hundred requests in a few seconds and forty of them are 429s.
  let sent = [];

  async function throttle() {
    for (;;) {
      const now = Date.now();
      sent = sent.filter((at) => now - at < RATE_WINDOW_MS);
      if (sent.length < RATE_LIMIT - RATE_MARGIN) {
        sent.push(now);
        return;
      }
      // Wait until the oldest request leaves the window, plus a little.
      await wait(RATE_WINDOW_MS - (now - sent[0]) + 250);
    }
  }

  async function get(path, params = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await getOnce(path, params);
      } catch (err) {
        lastError = err;
        if (!err.retryable || attempt === RETRY_DELAYS_MS.length) throw err;
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }

  async function getOnce(path, params = {}) {
    const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    await throttle();

    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new HuntressError('Could not reach Huntress', {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    if (response.status === 401) {
      throw new HuntressError('Huntress refused the credentials', {
        status: 401,
        detail: 'check the API key and secret',
      });
    }
    if (response.status === 403) {
      // Worth separating from 401: the key is real and the Huntress role
      // behind it is not allowed to read this.
      throw new HuntressError('The Huntress key is not permitted to read this', {
        status: 403,
        detail: 'the role behind the API key needs read access',
      });
    }
    if (!response.ok) {
      throw new HuntressError(`Huntress returned ${response.status} for ${path}`, {
        status: response.status === 404 ? 404 : 502,
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    const text = await response.text();
    try {
      return text === '' ? null : JSON.parse(text);
    } catch {
      throw new HuntressError(`Huntress returned a non JSON body for ${path}`);
    }
  }

  // Every page of a list endpoint. `key` is the plural root the API puts
  // the rows under, for example "organizations".
  async function getAll(path, key, params = {}, { maxPages = 40, onPage = null } = {}) {
    const rows = [];
    let pageToken = null;

    for (let page = 1; page <= maxPages; page += 1) {
      const payload = await get(path, { ...params, limit: MAX_PAGE_SIZE, page_token: pageToken });
      const batch = Array.isArray(payload?.[key]) ? payload[key] : [];
      rows.push(...batch);

      // What was fetched and how many, never what came back.
      if (onPage) onPage({ page, received: batch.length, soFar: rows.length });

      pageToken = payload?.pagination?.next_page_token ?? null;
      if (!pageToken || batch.length === 0) break;
    }

    return rows;
  }

  return { get, getAll, baseUrl, requestsInWindow: () => sent.length };
}
