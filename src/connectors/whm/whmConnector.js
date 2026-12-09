// What VersionFour reads from a cPanel & WHM server.
//
// The shaping functions are exported on their own so they can be unit
// tested without a server, which matters more here than usual: the zone
// parser decodes base64 out of a vendor payload, and getting that subtly
// wrong would put plausible-looking DNS in front of somebody at 2am.
//
// Read only. See ALLOWED_FUNCTIONS in whmClient.js for how that is held.

import { createWhmClient, WhmError } from './whmClient.js';

// Only the fields VersionFour documents. listaccts returns forty-odd per
// account, including mail limits and backup state that are the server's
// business rather than the client's documentation.
const ACCOUNT_FIELDS = [
  'domain', 'user', 'ip', 'email', 'plan', 'owner',
  'startdate', 'unix_startdate', 'suspended', 'suspendreason',
  'diskused', 'disklimit',
].join(',');

const text = (value) => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
};

// WHM is generous about what it calls a boolean: 0, 1, '0', '1', true.
export function asFlag(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  const word = text(value)?.toLowerCase();
  if (word === null) return null;
  if (['1', 'true', 'yes', 'on'].includes(word)) return true;
  if (['0', 'false', 'no', 'off'].includes(word)) return false;
  return null;
}

// Disk figures arrive as '972M', '8295M', 'unlimited' or a bare number of
// megabytes depending on the field and the version. Megabytes out, or
// null for unlimited, which is a real answer and not a zero.
export function asMegabytes(value) {
  const raw = text(value);
  if (raw === null) return null;
  if (/^unlimited$/i.test(raw)) return null;
  const match = raw.match(/^(-?[\d.]+)\s*([KMGT])?B?$/i);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (match[2] ?? 'M').toUpperCase();
  const scale = { K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024 }[unit] ?? 1;
  return Math.round(n * scale);
}

// unix_startdate is seconds since the epoch. startdate is a local string
// in the server's own timezone with no offset on it, so it is only used
// when the epoch one is missing, and then only as a date.
export function asStartDate(row = {}) {
  const epoch = Number(row.unix_startdate);
  if (Number.isFinite(epoch) && epoch > 0) return new Date(epoch * 1000).toISOString();
  const raw = text(row.startdate);
  if (raw === null) return null;
  const parsed = new Date(raw.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function asAccounts(rows = []) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      const domain = text(row?.domain)?.toLowerCase() ?? null;
      const user = text(row?.user);
      if (domain === null && user === null) return null;
      return {
        domain,
        user,
        ip: text(row?.ip),
        contactEmail: text(row?.email),
        plan: text(row?.plan),
        owner: text(row?.owner),
        startedAt: asStartDate(row),
        suspended: asFlag(row?.suspended) ?? false,
        // Only when it is actually suspended. WHM leaves the previous
        // reason in the field, so a live account can carry the words
        // from a suspension that was lifted a year ago.
        suspendReason: asFlag(row?.suspended) ? text(row?.suspendreason) : null,
        diskUsedMb: asMegabytes(row?.diskused),
        diskLimitMb: asMegabytes(row?.disklimit),
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.domain ?? '').localeCompare(b.domain ?? ''));
}

export function asZones(rows = []) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => text(row?.domain)?.toLowerCase() ?? null)
    .filter(Boolean)
    .filter((domain, i, all) => all.indexOf(domain) === i)
    .sort();
}

function decode(value) {
  if (typeof value !== 'string') return null;
  try {
    return Buffer.from(value, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

// parse_dns_zone returns one entry per line of the zone file: records,
// control statements ($TTL and friends) and comments. Only the records
// are documentation; the rest is file structure.
//
// Everything is base64 because a zone may legally hold bytes that are
// not text. Anything that will not decode is dropped rather than
// guessed at: a record we cannot read is not a record we should show.
export function asZoneRecords(payload = []) {
  if (!Array.isArray(payload)) return [];
  const rows = [];
  for (const entry of payload) {
    if (entry?.type !== 'record') continue;
    const name = decode(entry.dname_b64);
    const type = text(entry.record_type)?.toUpperCase() ?? null;
    if (name === null || type === null) continue;
    const parts = Array.isArray(entry.data_b64)
      ? entry.data_b64.map(decode).filter((part) => part !== null)
      : [];
    const ttl = Number.isFinite(Number(entry.ttl)) ? Number(entry.ttl) : null;
    rows.push({
      name: name.replace(/\.$/, '').toLowerCase(),
      type,
      ttl,
      data: parts.join(' '),
      lineIndex: Number.isFinite(Number(entry.line_index)) ? Number(entry.line_index) : null,
    });
  }
  return rows;
}

export function createWhmConnector(config) {
  const client = createWhmClient(config);

  async function testConnection() {
    try {
      // The cheapest read there is. It proves the hostname resolves, the
      // port answers, the certificate is trusted and the token works,
      // and it tells nobody anything they should not see.
      const value = await client.read('version');
      const version = value?.version ? String(value.version) : null;
      return {
        ok: true,
        detail: version === null
          ? `connected to ${client.host}`
          : `connected to ${client.host}, cPanel & WHM ${version}`,
      };
    } catch (err) {
      if (err instanceof WhmError) {
        return { ok: false, error: err.message, detail: err.detail };
      }
      return { ok: false, error: 'WHM connection failed', detail: err.message };
    }
  }

  // Every cPanel account on the server. One call, no paging: listaccts
  // returns the lot, and a VPS with more accounts than one response can
  // carry is not the problem this is being written for.
  async function listAccounts() {
    const value = await client.read('listaccts', { want: ACCOUNT_FIELDS });
    return asAccounts(value?.acct);
  }

  // Every zone the server is authoritative for. Not the same list as the
  // accounts: a DNS-only account has a zone and no website, and a parked
  // domain has a zone under somebody else's account.
  async function listZones() {
    const value = await client.read('listzones');
    return asZones(value?.zone);
  }

  async function readZone(domain) {
    const name = String(domain ?? '').trim().toLowerCase();
    if (name === '') throw new WhmError('A zone name is needed', { status: 400 });
    const value = await client.read('parse_dns_zone', { zone: name });
    return asZoneRecords(value?.payload);
  }

  // Several zones, one at a time and in order.
  //
  // Sequential on purpose. parse_dns_zone reads a file and parses it per
  // call, and a hundred of those fired at once at somebody's live web
  // server is a load test nobody asked for. `onZone` reports what was
  // fetched and how many records, never what came back.
  async function readZones(domains = [], { onZone = null, stopAfterFailures = 5 } = {}) {
    const zones = [];
    const failed = [];
    for (const domain of domains) {
      try {
        const records = await readZone(domain);
        zones.push({ domain, records });
        if (onZone) await onZone({ domain, records: records.length, read: zones.length });
      } catch (err) {
        failed.push({ domain, error: err.message });
        // A zone that is gone is one fact. The server having stopped
        // answering is another, and carrying on through a hundred of
        // those helps nobody.
        if (failed.length >= stopAfterFailures) break;
      }
    }
    return { zones, failed };
  }

  return { testConnection, listAccounts, listZones, readZone, readZones, host: client.host };
}
