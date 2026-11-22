// Network information: VLANs, subnets, wifi, WAN links and tunnels.
//
// Pure. No database, no network.
//
// This is structured rather than written in prose for one reason: stage 5
// pulls the same facts live from Unifi and Meraki, and a paragraph cannot be
// compared against what a controller reports. Structure now is what makes
// "hand-written beats imported, and imported never silently overwrites it"
// something the code can enforce later rather than something a document
// says.
//
// There is deliberately nowhere here to put a wifi key. Stored client
// credentials are stage 6, they begin with a decision rather than a build,
// and a passphrase field added because it would be handy is how this product
// becomes the worst security incident Lindentech has had. `security` says
// WPA3 Enterprise. It does not say what the passphrase is.

import { describeSource, countFreshness } from './provenance.js';

export const KINDS = [
  { key: 'vlan', name: 'VLAN', needs: [] },
  { key: 'subnet', name: 'Subnet', needs: ['cidr'] },
  { key: 'wifi', name: 'Wifi', needs: ['ssid'] },
  { key: 'wan', name: 'WAN link', needs: [] },
  { key: 'vpn', name: 'VPN or tunnel', needs: [] },
  { key: 'other', name: 'Other', needs: [] },
];

const KIND_KEYS = new Set(KINDS.map((k) => k.key));

// Anything that looks like it is trying to be a password. Checked rather
// than trusted, because the field it would go in is `notes` and somebody
// will try it once.
const SECRET_WORDS = /\b(password|passphrase|psk|pre-?shared key|wifi key|wpa key)\b/i;

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

export function parseCidr(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!match) return null;

  const octets = match.slice(1, 5).map(Number);
  if (octets.some((n) => n > 255)) return null;
  const prefix = Number(match[5]);
  if (prefix > 32) return null;

  const address = octets.reduce((acc, n) => (acc * 256) + n, 0);
  const size = 2 ** (32 - prefix);
  // The written address masked down to where the subnet actually starts, so
  // 10.0.1.37/24 and 10.0.1.0/24 are recognised as the same subnet rather
  // than as two.
  const first = Math.floor(address / size) * size;

  return {
    cidr: `${first >>> 24 & 255}.${first >>> 16 & 255}.${first >>> 8 & 255}.${first & 255}/${prefix}`,
    first,
    last: first + size - 1,
    prefix,
    // Written exactly as somebody typed it, so the screen can show both when
    // they differ rather than silently correcting a person.
    asWritten: value.trim(),
    masked: first !== address,
  };
}

export function validate(network = {}) {
  const kind = network.kind ?? 'vlan';
  if (!KIND_KEYS.has(kind)) throw bad('that is not a kind of network');

  const name = typeof network.name === 'string' ? network.name.trim() : '';
  if (!name) throw bad('a network needs a name');

  if (network.vlanId !== null && network.vlanId !== undefined && network.vlanId !== '') {
    const vlan = Number(network.vlanId);
    if (!Number.isInteger(vlan) || vlan < 1 || vlan > 4094) {
      throw bad('a VLAN id is a whole number between 1 and 4094');
    }
  }

  if (network.cidr) {
    if (!parseCidr(network.cidr)) {
      throw bad('a subnet looks like 10.0.1.0/24');
    }
  }

  if (kind === 'wifi' && !String(network.ssid ?? '').trim()) {
    throw bad('a wifi network needs an SSID');
  }
  if (kind === 'subnet' && !network.cidr) {
    throw bad('a subnet needs a range');
  }

  if (SECRET_WORDS.test(String(network.notes ?? '')) || SECRET_WORDS.test(String(network.security ?? ''))) {
    throw bad(
      'Secrets do not go in here. The security field says WPA3 Enterprise, not what the key is.',
    );
  }

  return true;
}

// --- what is wrong with what has been written --------------------------------
//
// These are documentation errors, not network errors, and the distinction
// matters. VersionFour is reporting what Lindentech has written down. It is
// not claiming to know what is on the wire.

export function conflicts(networks = []) {
  const found = [];

  const sameSite = (a, b) => (a.siteId ?? null) === (b.siteId ?? null);

  // Two VLANs with the same id at one site. One of the two is wrong, and
  // which one is a question only a person can answer.
  const byVlan = new Map();
  for (const network of networks) {
    if (network.vlanId === null || network.vlanId === undefined) continue;
    const key = `${network.siteId ?? 'client'}:${network.vlanId}`;
    if (!byVlan.has(key)) byVlan.set(key, []);
    byVlan.get(key).push(network);
  }
  for (const group of byVlan.values()) {
    if (group.length < 2) continue;
    found.push({
      kind: 'duplicate-vlan',
      detail: `VLAN ${group[0].vlanId} is written down ${group.length} times`,
      networks: group.map((n) => n.id),
    });
  }

  // Overlapping ranges. Two subnets that contain each other cannot both be
  // right, and routing that looks fine on a diagram stops being fine here.
  const ranges = networks
    .map((network) => ({ network, range: parseCidr(network.cidr) }))
    .filter((entry) => entry.range);

  for (let i = 0; i < ranges.length; i += 1) {
    for (let j = i + 1; j < ranges.length; j += 1) {
      const a = ranges[i];
      const b = ranges[j];
      if (!sameSite(a.network, b.network)) continue;
      if (a.range.first > b.range.last || b.range.first > a.range.last) continue;
      found.push({
        kind: a.range.cidr === b.range.cidr ? 'duplicate-subnet' : 'overlapping-subnet',
        detail: a.range.cidr === b.range.cidr
          ? `${a.range.cidr} is written down twice`
          : `${a.range.asWritten} and ${b.range.asWritten} overlap`,
        networks: [a.network.id, b.network.id],
      });
    }
  }

  return found;
}

// --- shaping for a screen -----------------------------------------------------

export function groupBySite(networks = [], sites = []) {
  const byId = new Map(sites.map((s) => [s.id, s]));
  const groups = new Map();

  for (const network of networks) {
    const key = network.siteId ?? null;
    if (!groups.has(key)) {
      groups.set(key, {
        siteId: key,
        siteName: key ? (byId.get(key)?.name ?? 'Unknown site') : 'Across the whole client',
        networks: [],
      });
    }
    groups.get(key).networks.push(network);
  }

  const placed = [...groups.values()].filter((g) => g.siteId !== null);
  placed.sort((a, b) => a.siteName.localeCompare(b.siteName));
  const everywhere = groups.get(null);
  return everywhere ? [everywhere, ...placed] : placed;
}

export function describe(network = {}, { systemName = null } = {}, now = new Date()) {
  const parts = [];
  if (network.vlanId !== null && network.vlanId !== undefined) parts.push(`VLAN ${network.vlanId}`);
  if (network.cidr) parts.push(network.cidr);
  if (network.ssid) parts.push(`SSID ${network.ssid}`);
  if (network.security) parts.push(network.security);

  return {
    line: parts.join(' · '),
    origin: describeSource(
      { source: network.source, systemName, lastFetchedAt: network.lastFetchedAt },
      now,
    ),
  };
}

// What a client's network documentation adds up to. Written so that a client
// with nothing recorded reads as "nothing recorded", never as a client with
// no networks.
export function coverage(networks = [], now = new Date()) {
  const byKind = {};
  for (const kind of KINDS) byKind[kind.key] = 0;
  for (const network of networks) {
    if (byKind[network.kind] !== undefined) byKind[network.kind] += 1;
  }
  return {
    total: networks.length,
    byKind,
    freshness: countFreshness(networks, now),
    conflicts: conflicts(networks).length,
    recorded: networks.length > 0,
  };
}
