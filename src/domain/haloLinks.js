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

// A client. Note `?&`, which is what Halo's own address bar produces, and
// which is reproduced here rather than tidied to `?`. The two are
// equivalent to every URL parser there is, but the one with evidence
// behind it is the one Glyn pasted, and a link that works matters more
// than a link that reads nicely.
//
// Also note `customers` plural here against `customer` singular for a
// contact. That is Halo, not a typo.
export function clientUrl(haloBaseUrl, haloClientId) {
  const root = base(haloBaseUrl);
  const clientId = id(haloClientId);
  if (!root || clientId === null) return null;
  return `${root}/customers?&clientid=${clientId}`;
}

// A site needs its client as well as itself: Halo opens the client and
// then selects the site within it. Both ids are on the sites table.
export function siteUrl(haloBaseUrl, haloClientId, haloSiteId) {
  const root = base(haloBaseUrl);
  const clientId = id(haloClientId);
  const siteId = id(haloSiteId);
  // A site whose client id we do not hold cannot be opened, and half a
  // link is no link.
  if (!root || clientId === null || siteId === null) return null;
  return `${root}/customers?&clientid=${clientId}&mainview=client`
    + `&inactive=false&hideinternal=false&siteid=${siteId}`;
}

// An asset.
//
// The URL Halo's address bar produces carries the asset group tree it was
// navigated through: selid, sellevel, selparentid. Those are where the
// user had clicked, not what the record is, and VersionFour does not hold
// them. So this is the record on its own.
export function assetUrl(haloBaseUrl, haloAssetId) {
  const root = base(haloBaseUrl);
  const assetId = id(haloAssetId);
  if (!root || assetId === null) return null;
  return `${root}/assets?id=${assetId}`;
}

// Still no link for an agent. Nobody has pasted one, and the path would
// be a guess. A link that 404s is worse than no link, because somebody
// clicks it at 2am and concludes the record is gone.
export const NOT_LINKED_YET = Object.freeze(['agent']);
