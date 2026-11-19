// A fetch wrapper with the auth header and normalised errors. No vendor SDK.
//
// Halo is OAuth2 client credentials: POST the id and secret to /auth/token,
// get a bearer token, use it until it expires. The token is cached per
// client instance so an import of 1,501 clients does not fetch sixteen.

// 30 seconds was not enough. A real import makes around 220 calls in a
// minute and Halo slows under that, so a page fetch timed out and took a
// whole scheduled run with it. The run recorded its own failure, which is
// the system working, but the failure itself was ours.
const DEFAULT_TIMEOUT_MS = 90_000;
// One retry on a timeout or a 429. Halo slowing down briefly is not the
// same as Halo being broken, and at 3am nobody is going to press the button
// again.
const RETRY_DELAYS_MS = [2_000, 8_000];
// Refreshed a minute early, so a token does not expire mid page.
const EXPIRY_SKEW_MS = 60_000;

export class HaloError extends Error {
  constructor(message, { status = 502, detail = null, retryable = false } = {}) {
    super(message);
    this.name = 'HaloError';
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

function trimSlash(value) {
  return String(value ?? '').replace(/\/+$/, '');
}

export function createHaloClient(config) {
  const baseUrl = trimSlash(config?.url);
  const clientId = config?.clientId ?? null;
  const clientSecret = config?.clientSecret ?? null;
  const tenant = config?.tenant ? String(config.tenant).trim() : null;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!baseUrl) throw new HaloError('Halo URL is not configured', { status: 503 });
  if (!clientId || !clientSecret) {
    throw new HaloError('Halo client id and secret are not configured', { status: 503 });
  }

  let token = null;
  let tokenExpiresAt = 0;

  function authUrl() {
    const url = new URL(`${baseUrl}/auth/token`);
    // Hosted Halo puts the tenant on the token request, not the API call.
    if (tenant) url.searchParams.set('tenant', tenant);
    return url.toString();
  }

  async function fetchToken() {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'all',
    });

    let response;
    try {
      response = await fetch(authUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new HaloError(`Could not reach Halo at ${baseUrl}`, {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    const text = await response.text();
    if (!response.ok) {
      // Never the body wholesale: a token error can echo the request back.
      throw new HaloError(`Halo refused the credentials (${response.status})`, {
        status: response.status === 401 || response.status === 400 ? 401 : 502,
        detail: response.status === 400 ? 'check the client id, secret and tenant' : null,
      });
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new HaloError('Halo returned a token response that is not JSON');
    }
    if (!payload.access_token) {
      throw new HaloError('Halo returned no access token');
    }

    token = payload.access_token;
    const lifetimeMs = (Number(payload.expires_in) || 3600) * 1000;
    tokenExpiresAt = Date.now() + lifetimeMs - EXPIRY_SKEW_MS;
    return token;
  }

  async function bearer({ force = false } = {}) {
    if (!force && token && Date.now() < tokenExpiresAt) return token;
    return fetchToken();
  }

  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

  // GET against the Halo API, with a short retry on the failures that are
  // worth retrying. `path` is relative, for example "/Client".
  async function get(path, params = {}, options = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await getOnce(path, params, options);
      } catch (err) {
        lastError = err;
        if (!err.retryable || attempt === RETRY_DELAYS_MS.length) throw err;
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }

  async function getOnce(path, params = {}, { retryOn401 = true } = {}) {
    const url = new URL(`${baseUrl}/api${path.startsWith('/') ? path : `/${path}`}`);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }

    const accessToken = await bearer();

    let response;
    try {
      response = await fetch(url.toString(), {
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new HaloError(`Could not reach Halo at ${baseUrl}`, {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    // A token can be revoked mid import. One forced refresh, then it is real.
    if (response.status === 401 && retryOn401) {
      await bearer({ force: true });
      return getOnce(path, params, { retryOn401: false });
    }

    if (!response.ok) {
      throw new HaloError(`Halo returned ${response.status} for ${path}`, {
        status: response.status === 404 ? 404 : 502,
        retryable: response.status >= 500 || response.status === 429,
      });
    }

    const text = await response.text();
    try {
      return text === '' ? null : JSON.parse(text);
    } catch {
      throw new HaloError(`Halo returned a non JSON body for ${path}`);
    }
  }

  return { get, baseUrl, hasToken: () => Boolean(token) };
}
