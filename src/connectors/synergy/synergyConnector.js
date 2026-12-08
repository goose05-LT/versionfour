// Synergy Wholesale: the domains Lindentech hold and the SSL certificates
// bought against them.
//
// Read only. Synergy is a registrar, and a connector that documents a
// registrar must never be the thing that renews, transfers or buys
// anything. See the allow list in synergyClient.js.
//
// The shaping is exported separately and is pure, so it is tested without a
// key, without the IP whitelist and without Synergy being up.
//
// What Synergy does NOT have, which shapes everything above this file:
// there is no customer, no sub-account and no client. It is one flat
// reseller account holding every domain Lindentech have ever registered for
// anybody. So nothing here guesses which client a domain belongs to. It
// reports what Synergy holds and the join happens in VersionFour, against
// domain assets that are already documented per client.

import { createSynergyClient, SynergyError } from './synergyClient.js';

const PAGE_SIZE = 100;

// --- pure shaping -----------------------------------------------------------

const text = (value) => {
  if (value === null || value === undefined) return null;
  const out = String(value).trim();
  return out === '' ? null : out;
};

// A date, only when we are certain what it says.
//
// Synergy's WSDL types every date as a string and their documentation does
// not say the format. An Australian registrar writing 03/04/2027 could mean
// either day first or month first, and a renewal date that is wrong by nine
// months is worse than one that is missing, because somebody will plan
// around it. So: ISO-like shapes are parsed, everything else comes back
// null and the raw text is kept alongside for the screen to show.
//
// When we have seen real data and know the format, add it here with a note
// saying where it was seen. Do not add it from a guess.
export function toIsoDate(value) {
  const raw = text(value);
  if (raw === null) return null;
  // 2027-04-18, 2027-04-18 09:00:00, 2027-04-18T09:00:00Z
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/.exec(raw);
  if (!m) return null;
  const [, y, mo, d] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${mo}-${d}`;
}

const list = (value) => {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
};

export function asCategories(value) {
  return list(value)
    .map((row) => ({ id: text(row?.id), name: text(row?.name), note: text(row?.note) }))
    .filter((row) => row.id !== null || row.name !== null);
}

// One domain, as VersionFour wants to read it.
//
// `expiresOn` is the parsed date or null; `expiresOnRaw` is what Synergy
// actually said. Absent is not empty: a domain whose expiry we could not
// read is a different fact from one with no expiry, and the screen says
// which.
// Synergy list a name and send nothing else with it, often. On
// Lindentech's account on 08/12/2026 that was 114 of 347 domains: no
// registry id, no status, no expiry, no nameservers, nothing. A third of
// the account.
//
// We do not know why, and this file is not the place to guess. What it
// must not do is let those render beside a real row as though the blanks
// were facts about the domain. Absent is not empty: "Synergy told us
// nothing about this" and "this domain has no expiry" are different, and
// only one of them is true here.
function detailsMissing(row) {
  return text(row?.domainRoid) === null
    && text(row?.domain_status) === null
    && text(row?.domain_expiry) === null;
}

export function asDomains(rows = []) {
  return list(rows).map((row) => ({
    detailsMissing: detailsMissing(row),
    externalId: text(row?.domainRoid) ?? text(row?.domainName),
    name: (text(row?.domainName) ?? '').toLowerCase().replace(/\.+$/, '') || null,
    status: text(row?.domain_status),
    transferStatus: text(row?.transfer_status),
    expiresOn: toIsoDate(row?.domain_expiry),
    expiresOnRaw: text(row?.domain_expiry),
    // Synergy send 1 and 0 here, and an older shape sends the words. Both
    // are read, and anything else is null rather than false, because "we
    // do not know whether this renews itself" is not "it does not".
    autoRenew: readFlag(row?.autoRenew),
    idProtect: readFlag(row?.idProtect),
    nameServers: list(row?.nameServers).map(text).filter(Boolean),
    dnsConfigName: text(row?.dnsConfigName),
    registryId: text(row?.registryID),
    icannStatus: text(row?.icannStatus),
    categories: asCategories(row?.categories),
  })).filter((row) => row.name !== null);
}

export function readFlag(value) {
  if (value === null || value === undefined || value === '') return null;
  const word = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'enabled'].includes(word)) return true;
  if (['0', 'false', 'no', 'off', 'disabled'].includes(word)) return false;
  return null;
}

// A certificate's subject, and whether it is a wildcard.
//
// This is the only hook a certificate has to anything else: Synergy do not
// record who a certificate is for, only what name it covers. *.example.com
// and example.com are the same company's certificate as far as finding its
// owner goes, so the star is stripped for matching and kept in the label.
export function certificateSubject(commonName) {
  const raw = (text(commonName) ?? '').toLowerCase().replace(/\.+$/, '');
  if (raw === '') return { subject: null, wildcard: false };
  const wildcard = raw.startsWith('*.');
  return { subject: wildcard ? raw.slice(2) : raw, wildcard };
}

export function asCertificates(rows = []) {
  return list(rows).map((row) => {
    const { subject, wildcard } = certificateSubject(row?.commonName);
    return {
      externalId: text(row?.certID),
      productId: text(row?.productID),
      commonName: text(row?.commonName),
      subject,
      wildcard,
      status: text(row?.status),
      startsOn: toIsoDate(row?.startDate),
      expiresOn: toIsoDate(row?.expireDate),
      expiresOnRaw: text(row?.expireDate),
      orderedOn: toIsoDate(row?.orderDate),
      // Set when Synergy have reissued or renewed into a new certificate.
      // Worth carrying: it is how a screen explains why an expired
      // certificate is not a problem.
      replacedByExternalId: text(row?.newCertID),
    };
  }).filter((row) => row.externalId !== null);
}

// Whether a certificate is in force, which is not the same as the word in
// its status field.
//
// Same trap as Halo's "active" on an ended agreement: a certificate that
// has been replaced still reads as issued. A screen that counts those is a
// screen that says a client has three certificates on one host.
//
// The status words below are the ones Lindentech's own account actually
// returns, read on 08/12/2026: ACTIVE, PENDING and REFUNDED, out of 105
// certificates of which 90 had already been replaced. The first guess at
// this list was written from the WSDL and had neither PENDING nor
// REFUNDED in it, so five certificates that are not in force were being
// counted as though they were.
//
// Both are no, and for opposite reasons, which is why `certificateStage`
// below keeps them apart rather than flattening them into "not live".
// A refunded certificate was bought and unbought and will never exist. A
// pending one is ordered and not issued yet, so it is a thing somebody is
// waiting on, and that belongs on a screen.
const DEAD = ['cancelled', 'canceled', 'revoked', 'expired', 'rejected', 'refunded'];
const NOT_YET = ['pending', 'processing', 'awaiting_configuration'];

export function certificateStage(row = {}, today = new Date()) {
  if (row.replacedByExternalId) return 'replaced';
  const word = String(row.status ?? '').trim().toLowerCase();
  if (DEAD.includes(word)) return 'gone';
  if (NOT_YET.includes(word)) return 'pending';
  if (row.expiresOn) {
    const day = today.toISOString().slice(0, 10);
    if (row.expiresOn < day) return 'expired';
  }
  return 'live';
}

export function certificateIsLive(row = {}, today = new Date()) {
  return certificateStage(row, today) === 'live';
}

// --- the connector ----------------------------------------------------------

export function createSynergyConnector(config) {
  const client = createSynergyClient(config);

  async function testConnection() {
    try {
      // The cheapest read there is, and it proves three things at once:
      // the IP is whitelisted, the API is switched on, and the key works.
      const value = await client.read('balanceQuery');
      const balance = value?.balance === undefined ? null : String(value.balance);
      return {
        ok: true,
        detail: balance === null
          ? 'connected'
          : `connected, account balance ${balance}`,
      };
    } catch (err) {
      if (err instanceof SynergyError) {
        return { ok: false, error: err.message, detail: err.detail };
      }
      return { ok: false, error: 'Synergy Wholesale connection failed', detail: err.message };
    }
  }

  // Every domain in the account, paged.
  //
  // listDomains returns the same rich shape as bulkDomainInfo, categories
  // included, so one pass over the pages is the whole picture and there is
  // no second call per domain.
  async function listDomains({ onPage = null, pageSize = PAGE_SIZE } = {}) {
    const rows = [];
    for (let page = 1; ; page += 1) {
      const value = await client.read('listDomains', { page, limit: pageSize });
      const batch = asDomains(value?.domainList);
      rows.push(...batch);
      if (onPage) await onPage({ page, read: batch.length, total: rows.length });
      // Synergy echo the page and limit back. Trust the count of what
      // arrived rather than the echo: a short page is the last page.
      if (batch.length < pageSize) break;
      // A registrar with more than this many domains is not Lindentech,
      // and an unbounded loop against somebody else's API is not a thing
      // to leave running at 3am.
      if (page >= 200) break;
    }
    return rows;
  }

  // Every certificate. SSL_listAllCerts takes no paging arguments at all,
  // so this is one call and whatever it gives us.
  async function listCertificates() {
    const value = await client.read('SSL_listAllCerts');
    return asCertificates(value?.certs);
  }

  // The categories Synergy hold, which is the one place in their system
  // that could carry a client name. Whether Lindentech use them that way is
  // a question for the data, not for this file.
  async function listCategories() {
    const value = await client.read('listDomainCategories');
    return asCategories(value?.domainCategories);
  }

  return { testConnection, listDomains, listCertificates, listCategories };
}
