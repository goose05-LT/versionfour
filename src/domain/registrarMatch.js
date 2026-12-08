// Lining up what Synergy Wholesale holds against what VersionFour has
// documented. Pure: no database, no network.
//
// The thing that shapes all of this: Synergy has no concept of a client.
// It is one flat reseller account holding every domain Lindentech have
// ever registered for anybody, and every certificate bought against them.
// So Synergy can never tell us whose a domain is. VersionFour already
// knows, because a domain asset belongs to exactly one client, and the
// join runs through that.
//
// Which means this module decides who a certificate belongs to. That is
// the highest consequence thing in the Synergy work, and it is the reason
// everything below refuses rather than guesses. Attaching a client's
// certificate to the wrong client puts one client's infrastructure on
// another client's page, and the person reading it has no way to know.
//
// Three refusals, all deliberate:
//
//   a name that is not a domain      reported, never matched
//   one name, two clients            reported as a tie, neither wins
//   a subject nobody has documented  reported as a gap, left unattached
//
// A tie is the one worth saying twice. Two clients documenting
// example.com is not a thing that should happen, but it does, usually
// because one of them is wrong. Picking the first would hide the mistake
// behind a page that looks right.

import { normaliseDomain } from './domainMatch.js';

// How far up a certificate's subject we are willing to walk looking for a
// domain we hold. mail.example.com.au has to find example.com.au, and a
// public suffix list is the usual way. We have no list and will not ship a
// guess at one, so instead the walk only ever matches names somebody has
// actually documented: "com.au" can only match if a person documented a
// domain called com.au, which is a different mistake to fix.
const MIN_LABELS = 2;

export function domainKey(value) {
  return normaliseDomain(value) || null;
}

// Every name a subject could reasonably belong to, longest first, so the
// most specific documented domain wins. mail.fin.example.com.au gives
// mail.fin.example.com.au, fin.example.com.au, example.com.au, com.au.
export function parentKeys(key) {
  const parts = String(key ?? '').split('.').filter(Boolean);
  const out = [];
  for (let i = 0; i + MIN_LABELS <= parts.length; i += 1) {
    out.push(parts.slice(i).join('.'));
  }
  return out;
}

// Our documented domains, indexed by name, with ties kept rather than
// resolved.
//
// assets  [{ id, name, clientId, clientName, status, source }]
export function indexDomainAssets(assets = []) {
  const byKey = new Map();
  const notADomainName = [];

  for (const asset of assets) {
    const key = domainKey(asset?.name);
    if (!key) {
      notADomainName.push({ assetId: asset?.id ?? null, name: asset?.name ?? null });
      continue;
    }
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(asset);
  }

  return { byKey, notADomainName };
}

// Who owns this name, or why we are not saying.
//
// Two assets in the SAME client is not a tie: somebody documented
// example.com and www.example.com separately, both are that client's, and
// the client is not in doubt. Two assets in DIFFERENT clients is a tie and
// nothing is returned.
export function ownerOf(byKey, key) {
  const held = key ? (byKey.get(key) ?? []) : [];
  if (held.length === 0) return { client: null, assets: [], tie: null };

  const clients = new Map();
  for (const asset of held) clients.set(String(asset.clientId), asset);

  if (clients.size > 1) {
    return {
      client: null,
      assets: held,
      tie: [...clients.values()].map((a) => ({
        clientId: a.clientId,
        clientName: a.clientName ?? null,
        assetId: a.id,
        name: a.name,
      })),
    };
  }

  const [first] = held;
  return {
    client: { clientId: first.clientId, clientName: first.clientName ?? null },
    assets: held,
    tie: null,
  };
}

// What Synergy holds, lined up against what we have documented.
//
// assets        our domain assets         [{ id, name, clientId, clientName, ... }]
// domains       Synergy's domains         from asDomains()
// certificates  Synergy's certificates    from asCertificates(), already
//                                         filtered to the live ones by the
//                                         caller, because deciding what
//                                         "live" means is the connector's
//                                         job and not this one's
export function matchRegistrar({ assets = [], domains = [], certificates = [] } = {}) {
  const { byKey, notADomainName } = indexDomainAssets(assets);

  const domainRows = domains.map((domain) => {
    const key = domainKey(domain.name);
    const owner = ownerOf(byKey, key);
    return {
      ...domain,
      key,
      // Named rather than skipped. A domain Synergy holds whose name we
      // cannot parse is our problem to look at, not a row to drop.
      unreadableName: key === null,
      clientId: owner.client?.clientId ?? null,
      clientName: owner.client?.clientName ?? null,
      assetIds: owner.assets.map((a) => a.id),
      tie: owner.tie,
      // The gap worth having: Synergy are renewing this and paying for
      // it, and nobody here has written down whose it is.
      //
      // A row Synergy listed without any detail is left out of it. We do
      // not know enough about those to call them a gap, and 114 of them
      // on one account would swamp the ones that are.
      undocumented: key !== null && owner.assets.length === 0 && !domain.detailsMissing,
    };
  });

  // A certificate finds its client through a domain, and through nothing
  // else. The common name is the only thing a certificate carries that
  // could identify a client at all, and inferring one from, say, the
  // product or the order date would be inventing it.
  const synergyDomainKeys = new Map();
  for (const row of domainRows) {
    if (row.key && !synergyDomainKeys.has(row.key)) synergyDomainKeys.set(row.key, row);
  }

  const certificateRows = certificates.map((cert) => {
    const subjectKey = domainKey(cert.subject);
    const candidates = subjectKey ? parentKeys(subjectKey) : [];

    let matchedKey = null;
    let owner = { client: null, assets: [], tie: null };
    for (const candidate of candidates) {
      const found = ownerOf(byKey, candidate);
      if (found.assets.length === 0) continue;
      matchedKey = candidate;
      owner = found;
      break;
    }

    // Did not find a documented domain, but Synergy hold the name. Worth
    // separating: "we have not documented this domain" is a different
    // job from "this certificate is for a domain nobody anywhere knows
    // about", which usually means it is a client's own registration.
    const heldBySynergy = matchedKey === null
      && candidates.some((candidate) => synergyDomainKeys.has(candidate));

    return {
      ...cert,
      subjectKey,
      matchedDomainKey: matchedKey,
      // Set when the certificate is for a subdomain of the domain it
      // matched. The screen says so, because "mail.example.com.au, on
      // example.com.au" is a fact a person should be able to check.
      viaParentDomain: Boolean(matchedKey) && matchedKey !== subjectKey,
      unreadableSubject: subjectKey === null,
      clientId: owner.client?.clientId ?? null,
      clientName: owner.client?.clientName ?? null,
      domainAssetIds: owner.assets.map((a) => a.id),
      tie: owner.tie,
      heldBySynergyNotDocumented: heldBySynergy,
      // Needs a person. Not "we found no domain": a certificate whose
      // domain two clients both claim found a domain and still has no
      // client, and that one needs a person more than the others, not
      // less. The question this answers is whose certificate this is,
      // so the test is whether we can say.
      needsMapping: owner.client === null,
    };
  });

  domainRows.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  certificateRows.sort((a, b) => String(a.commonName ?? '').localeCompare(String(b.commonName ?? '')));

  return {
    domains: domainRows,
    certificates: certificateRows,
    notADomainName,
    counts: {
      documented: assets.length,
      heldAtSynergy: domainRows.length,
      domainsMatched: domainRows.filter((r) => r.clientId).length,
      domainsUndocumented: domainRows.filter((r) => r.undocumented).length,
      domainsTied: domainRows.filter((r) => r.tie).length,
      // Counted and named, never folded into the others. These are the
      // rows Synergy listed and told us nothing else about.
      domainsListedWithoutDetail: domainRows.filter((r) => r.detailsMissing).length,
      certificates: certificateRows.length,
      certificatesMatched: certificateRows.filter((r) => r.clientId).length,
      certificatesNeedingMapping: certificateRows.filter((r) => r.needsMapping).length,
      certificatesTied: certificateRows.filter((r) => r.tie).length,
      notADomainName: notADomainName.length,
    },
  };
}

// Which of these domains to write down, and why not for the rest.
//
// Pure, and separated from the service on purpose: this is the rule that
// decides whether a new domain asset gets created, and creating the wrong
// one is how a certificate ends up on the wrong client's page. It is
// worth being able to test without a database, a key or Synergy being up.
//
// wanted    normalised keys the person asked for
// heldByKey what the registrar actually holds, keyed      Map(key -> row)
// byKey     what we already document, keyed               Map(key -> assets)
export function planAdoption({ wanted = [], heldByKey = new Map(), byKey = new Map() } = {}) {
  const toCreate = [];
  const skipped = [];

  for (const key of [...new Set(wanted.filter(Boolean))]) {
    const row = heldByKey.get(key);
    if (!row) {
      skipped.push({ key, why: 'The registrar does not hold that domain.' });
      continue;
    }

    const owner = ownerOf(byKey, key);
    if (owner.assets.length > 0) {
      // Refused rather than duplicated. Two assets for one name across
      // two clients is exactly the tie that makes the matcher refuse to
      // say whose a certificate is, so creating one here would break the
      // thing this exists to feed.
      skipped.push({
        key,
        why: owner.client
          ? `Already documented against ${owner.client.clientName ?? 'another client'}.`
          : 'Already documented, by more than one client.',
        clientId: owner.client?.clientId ?? null,
      });
      continue;
    }

    // The name comes from the registrar, never from the request.
    toCreate.push({ key, name: row.name, detailsMissing: Boolean(row.detailsMissing) });
  }

  return { toCreate, skipped };
}
