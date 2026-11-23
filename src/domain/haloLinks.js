// Links back into Halo, built from the tenant's own configured address.
//
// Pure. No database, no network.
//
// The address is not hardcoded, because the connector seam means anybody's
// Halo can be connected: it comes from `connector_credentials.config.url`,
// which is the same value the API calls are made against. For Lindentech
// that is https://lindentech.halopsa.com, and the link to a contact is
// /customer?userid=16872.
//
// Built on the server rather than in the browser, so the browser never
// has to know how a Halo URL is shaped and never sees the connector
// config to find out.

function base(url) {
  const raw = typeof url === 'string' ? url.trim() : '';
  if (raw === '') return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  // Only http and https reach a browser from this application, here as
  // everywhere else.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

function id(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// A contact, which Halo calls a user. Confirmed against a real Halo on
// 23/11/2026: https://lindentech.halopsa.com/customer?userid=16872
export function contactUrl(haloBaseUrl, haloId) {
  const root = base(haloBaseUrl);
  const userId = id(haloId);
  // No address configured, or a contact that did not come from Halo. Both
  // mean no link, and no link is better than one that goes nowhere.
  if (!root || userId === null) return null;
  return `${root}/customer?userid=${userId}`;
}

// Deliberately only the one.
//
// A client and a site have their own pages in Halo and the path for each
// is a guess from here. A link that 404s is worse than no link, because
// somebody clicks it at 2am and concludes the record is gone. When
// somebody pastes a real example of each, they go in beside this one and
// are tested the same way.
export const NOT_LINKED_YET = Object.freeze(['client', 'site', 'asset', 'agent']);
