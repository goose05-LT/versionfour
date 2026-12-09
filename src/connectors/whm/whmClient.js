// A fetch wrapper with the auth header and normalised errors. No vendor
// SDK.
//
// This is cPanel & WHM's own API, not VentraIP's. Glyn, 09/12/2026, when
// asked what a VentraIP integration would read: "We are using the VPS so
// surely you can see the accounts and their dns zones etc."
//
// He is right, and it is worth writing down why the question came up.
// VentraIP sell the VPS and have no public API of their own. VIPcontrol
// offers none, and "VentraIP Wholesale" is the old name for Synergy
// Wholesale, which VersionFour already reads as the registrar. The thing
// on that VPS with an API is WHM, and WHM is where the 43 cPanel accounts
// and their DNS zones live. So this connector is named for the software
// it talks to, and the host it talks to is named on screen.
//
//   endpoint  https://<host>:2087/json-api/<function>?api.version=1
//   auth      Authorization: whm <user>:<token>
//
// Documented at https://api.docs.cpanel.net/whm/tokens/.
//
// WHM answers 200 with metadata.result 0 for a refused call, so a status
// check alone is not enough and `read` checks both.

// 2087 is WHM over TLS. 2086 is the same thing in the clear and is not
// offered here: this credential can read every client's zone.
const DEFAULT_PORT = 2087;
const DEFAULT_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [2_000, 8_000];

// The only functions this client will call.
//
// Written out one per line rather than matched with a pattern, for the
// same reason the Synergy client does it: a pattern is how `listzones`
// quietly becomes `killdns` one afternoon. WHM API 1 carries
// `adddns`, `addzonerecord`, `editzonerecord`, `removezonerecord`,
// `resetzone`, `mass_edit_dns_zone`, `suspendacct`, `passwd` and
// `createacct` on the same endpoint with the same token. Every one of
// them changes a live client's hosting or DNS.
//
// VersionFour documents infrastructure; it does not change it. Adding to
// this list is a decision, separately approved, and never a convenience
// added while building a read.
export const ALLOWED_FUNCTIONS = Object.freeze([
  // The cheapest call there is, and it proves the host, the port, the
  // certificate and the token in one go.
  'version',
  'listaccts',
  'listzones',
  'parse_dns_zone',
]);

export class WhmError extends Error {
  constructor(message, { status = 502, detail = null, retryable = false } = {}) {
    super(message);
    this.name = 'WhmError';
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

// WHM on 2087 normally carries a valid AutoSSL certificate for the
// server's own hostname and nothing else, so an IP address will fail the
// handshake even when the server is perfectly healthy. That is worth its
// own sentence rather than a generic "could not reach", because the fix
// is to type the hostname and nobody would guess that from a timeout.
export const TLS_HELP = 'WHM presents a certificate for the server’s hostname. '
  + 'Use that hostname rather than its IP address. VersionFour will not skip the '
  + 'certificate check: this token can read every client’s DNS zone.';

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

// A hostname, with whatever somebody pasted around it taken off. People
// paste "https://vps.example.com.au:2087/scripts/..." because that is
// what is in the address bar when they are looking at WHM.
export function hostFrom(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return null;
  const withoutScheme = raw.replace(/^[a-z]+:\/\//i, '');
  const host = withoutScheme.split('/')[0].split('?')[0];
  // A trailing :2087 is the port, which is configured separately.
  const bare = host.replace(/:\d+$/, '');
  return bare === '' ? null : bare.toLowerCase();
}

export function createWhmClient(config) {
  const host = hostFrom(config?.host);
  const user = config?.user ? String(config.user).trim() : null;
  const token = config?.apiToken ? String(config.apiToken).trim() : null;
  const port = Number(config?.port) || DEFAULT_PORT;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!host) throw new WhmError('The WHM host is not configured', { status: 503 });
  if (!user) throw new WhmError('The WHM user is not configured', { status: 503 });
  if (!token) throw new WhmError('The WHM API token is not configured', { status: 503 });

  const baseUrl = `https://${host}:${port}/json-api`;
  const authorization = `whm ${user}:${token}`;

  async function read(fn, params = {}) {
    if (!ALLOWED_FUNCTIONS.includes(fn)) {
      // Not a vendor error. This is us refusing to make the call.
      throw new WhmError(`${fn} is not a function VersionFour is allowed to call`, {
        status: 403,
        detail: 'read only by allow list',
      });
    }

    let lastError = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await readOnce(fn, params);
      } catch (err) {
        lastError = err;
        if (!err.retryable || attempt === RETRY_DELAYS_MS.length) throw err;
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }

  async function readOnce(fn, params) {
    const url = new URL(`${baseUrl}/${fn}`);
    url.searchParams.set('api.version', '1');
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // A certificate failure is a different problem from an unreachable
      // host and has a different fix, so it does not get the same words.
      const cause = err?.cause?.code ?? err?.code ?? '';
      const isTls = typeof cause === 'string' && (
        cause.startsWith('ERR_TLS')
        || cause.startsWith('UNABLE_TO_')
        || cause.startsWith('SELF_SIGNED')
        || cause.startsWith('DEPTH_ZERO')
        || cause.startsWith('CERT_')
        || cause === 'ERR_SSL_WRONG_VERSION_NUMBER'
        || cause === 'HOSTNAME_MISMATCH'
      );
      if (isTls) {
        throw new WhmError(`WHM at ${host} presented a certificate this server will not accept`, {
          status: 502,
          detail: TLS_HELP,
        });
      }
      throw new WhmError(`Could not reach WHM at ${host}:${port}`, {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : (err.message ?? String(cause)),
        retryable: true,
      });
    }

    if (response.status === 401 || response.status === 403) {
      throw new WhmError('WHM refused the token', {
        status: 401,
        detail: 'check the user and the API token, and that the token has the ACLs it needs',
      });
    }
    if (!response.ok) {
      throw new WhmError(`WHM returned ${response.status} for ${fn}`, {
        status: response.status === 404 ? 404 : 502,
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    const text = await response.text();
    let payload;
    try {
      payload = text === '' ? null : JSON.parse(text);
    } catch {
      // The usual cause is something other than WHM answering on this
      // port, which is worth saying rather than "bad JSON".
      throw new WhmError(`${host}:${port} answered ${fn} with something that is not WHM`, {
        status: 502,
        detail: 'expected JSON from WHM API 1',
      });
    }

    // 200 is not success here. metadata.result is.
    const meta = payload?.metadata ?? {};
    if (meta.result !== undefined && Number(meta.result) !== 1) {
      throw new WhmError(`WHM refused ${fn}`, {
        status: 502,
        detail: meta.reason ? String(meta.reason) : null,
      });
    }

    return payload?.data ?? null;
  }

  return { read, host, port, baseUrl };
}
