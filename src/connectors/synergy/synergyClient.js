// A fetch wrapper for Synergy Wholesale, with the credentials and normalised
// errors. No vendor SDK. The envelope building and XML reading are next door
// in soap.js, which is pure and tested.
//
// Read from the WSDL on 08/12/2026, not from the PDF:
//
//   endpoint     https://api.synergywholesale.com:443/server.php
//   style        rpc, use encoded, namespace urn:WholesaleSystem
//   soapAction   urn:WholesaleSystem#<operation>
//   auth         resellerID and apiKey, in the body of every single call
//
// Three things about this API shape the file.
//
// 1. There is no bearer token and no session. The key is in the body of
//    every request, which means no request may ever be logged, not even
//    at debug, and no error may echo what was sent. One key reads every
//    domain and every certificate in Lindentech's whole reseller account.
//
// 2. Synergy whitelist by IP, and a call from an address they do not know
//    is NOT refused at the HTTP layer. Probed from a whitelisted address on
//    08/12/2026 with a deliberately invalid key: the endpoint answered
//    HTTP 200 with a perfectly ordinary typed response carrying
//    statusCode 2001, status ERR_LOGIN_FAILED, reason "Unable to login
//    successfully". So a missing whitelist entry and a wrong key look the
//    same from here, and the error below says both rather than sending
//    somebody to re-check a key that was never wrong.
//
// 3. SOAP has two ways to fail and they mean different things. A SOAP
//    fault is the transport saying "that was not a request"; a response
//    with status NOT OK in it is Synergy saying "I understood you and the
//    answer is no". Both are errors here, but only the second one is
//    worth showing a person verbatim.
//
// READ ONLY, enforced by an allow list of operation names rather than by
// anything about the verb, because every SOAP call is a POST and there is
// no safe-by-construction shape available. It matters here more than most:
// the same endpoint and the same key can register a domain, renew one at
// cost, transfer one away, change nameservers, and buy a certificate.

import { buildEnvelope, parseEnvelope, SoapFault, SoapParseError } from './soap.js';

const ENDPOINT = 'https://api.synergywholesale.com/server.php';
const NAMESPACE = 'urn:WholesaleSystem';
const DEFAULT_TIMEOUT_MS = 45_000;

// Synergy publish no rate limit. These are ours, kept deliberately modest
// because a documentation sync is never urgent and a registrar is not a
// thing to hammer.
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

const RETRY_DELAYS_MS = [5_000, 20_000];

// Every operation this connector may call. Reads only.
//
// Written out one per line rather than matched with a pattern, because a
// pattern is how `SSL_getSSLCertificate` quietly becomes
// `SSL_purchaseSSLCertificate` one afternoon. Adding to this list is a
// decision, and a write path into a registrar is a separate decision,
// separately approved.
export const ALLOWED_OPERATIONS = Object.freeze([
  // Cheapest call that proves the key and the whitelist, and nothing else.
  'balanceQuery',
  'listDomains',
  'bulkDomainInfo',
  'domainInfo',
  'listDomainCategories',
  'SSL_listAllCerts',
  'SSL_getSSLCertificate',
]);

export class SynergyError extends Error {
  constructor(message, { status = 502, detail = null, retryable = false } = {}) {
    super(message);
    this.name = 'SynergyError';
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

// Synergy answer "OK" in a status field on nearly every response, with the
// real complaint in errorMessage. A few older operations use statusCode and
// reason instead, so both are read.
// Synergy say ERR_LOGIN_FAILED for a wrong key, a wrong reseller ID and an
// address that is not on their whitelist, so the advice has to cover all
// three. Verified on 08/12/2026: statusCode 2001 with that status word.
export const LOGIN_FAILED_HELP = 'Synergy could not log the call in. That is the '
  + 'reseller ID, the API key, or this server’s IP address not being on the '
  + 'whitelist under Account Functions, API Information. Synergy report all three '
  + 'the same way, so check the whitelist even if the key is known to be right.';

export function readStatus(value) {
  const status = String(value?.status ?? '').trim().toUpperCase();
  const code = value?.statusCode === undefined ? null : Number(value.statusCode);
  const message = String(value?.errorMessage ?? value?.reason ?? '').trim();
  if (status === 'OK' || code === 200) return { ok: true, message: message || null };
  // An empty status with nothing else wrong is not a failure. Some
  // responses simply do not carry one, and inventing a failure from a
  // missing field would take a working screen down.
  if (status === '' && code === null) return { ok: true, message: message || null };
  return { ok: false, message: message || `Synergy returned ${status || code}` };
}

export function createSynergyClient(config) {
  const resellerID = config?.resellerId ? String(config.resellerId).trim() : null;
  const apiKey = config?.apiKey ? String(config.apiKey).trim() : null;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = config?.endpoint ?? ENDPOINT;

  if (!resellerID || !apiKey) {
    throw new SynergyError('The Synergy reseller ID and API key are not configured', {
      status: 503,
    });
  }

  let sent = [];

  async function throttle() {
    for (;;) {
      const now = Date.now();
      sent = sent.filter((at) => now - at < RATE_WINDOW_MS);
      if (sent.length < RATE_LIMIT) {
        sent.push(now);
        return;
      }
      await wait(RATE_WINDOW_MS - (now - sent[0]) + 250);
    }
  }

  async function once(operation, params) {
    // Built here and never held anywhere it could be logged. It has the
    // key in it.
    const envelope = buildEnvelope({
      namespace: NAMESPACE,
      operation,
      params: { resellerID, apiKey, ...params },
    });

    await throttle();

    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'text/xml; charset=utf-8',
          soapaction: `${NAMESPACE}#${operation}`,
          accept: 'text/xml',
        },
        body: envelope,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new SynergyError('Could not reach Synergy Wholesale', {
        status: 502,
        detail: err.name === 'TimeoutError' ? 'timed out' : err.message,
        retryable: true,
      });
    }

    // Kept even though the probe came back 200, because an edge in front
    // of their application may still refuse before the application sees
    // the call, and that refusal means something different.
    if (response.status === 401 || response.status === 403) {
      throw new SynergyError('Synergy Wholesale refused the connection', {
        status: 403,
        detail: 'check that this server’s IP address is whitelisted under '
          + 'Account Functions, API Information, and that the API is enabled',
      });
    }

    if (response.status === 429) {
      throw new SynergyError('Synergy Wholesale rate limited the request', {
        status: 429, retryable: true,
      });
    }

    const text = await response.text();

    if (!response.ok && !text.includes('Envelope')) {
      // Not a SOAP response at all: a gateway page, usually. Never the
      // body, which on some edges echoes the request.
      throw new SynergyError(`Synergy Wholesale returned ${response.status}`, {
        status: response.status >= 500 ? 502 : response.status,
        retryable: response.status >= 500,
      });
    }

    let parsed;
    try {
      parsed = parseEnvelope(text);
    } catch (err) {
      if (err instanceof SoapFault) {
        throw new SynergyError('Synergy Wholesale rejected the request', {
          status: 502,
          // The fault string is theirs and says something useful, like an
          // unknown operation. It never contains what we sent.
          detail: err.message,
        });
      }
      if (err instanceof SoapParseError) {
        throw new SynergyError('Synergy Wholesale returned something that is not SOAP', {
          status: 502,
          detail: err.message,
          retryable: true,
        });
      }
      throw err;
    }

    return parsed.value;
  }

  async function call(operation, params = {}) {
    if (!ALLOWED_OPERATIONS.includes(operation)) {
      // Thrown before anything is built, so a mistake cannot reach their
      // API even once.
      throw new SynergyError(`${operation} is not a read this connector may make`, {
        status: 403,
      });
    }

    let lastError = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await once(operation, params);
      } catch (err) {
        lastError = err;
        if (!err.retryable || attempt === RETRY_DELAYS_MS.length) throw err;
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }

  // The same call, with Synergy's own "I understood you and the answer is
  // no" turned into an error. Separate from `call` because a couple of
  // reads want to see a refusal rather than throw on it.
  async function read(operation, params = {}) {
    const value = await call(operation, params);
    const status = readStatus(value);
    if (!status.ok) {
      const loginFailed = String(value?.status ?? '').toUpperCase().includes('LOGIN_FAILED')
        || Number(value?.statusCode) === 2001;
      throw new SynergyError(
        loginFailed
          ? 'Synergy Wholesale would not accept the connection'
          : `Synergy Wholesale could not complete ${operation}`,
        {
          status: loginFailed ? 401 : 502,
          detail: loginFailed ? LOGIN_FAILED_HELP : status.message,
        },
      );
    }
    return value;
  }

  return {
    call,
    read,
    endpoint,
    allowedOperations: () => [...ALLOWED_OPERATIONS],
  };
}
