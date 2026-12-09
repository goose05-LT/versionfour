// What a cPanel & WHM server knows about a domain, and how that lands on
// the domain record somebody already documented.
//
// Pure. No database, no network.
//
// This is the second source to write onto a domain, and the first time
// the overlay rule in docs/DOMAINS_AND_DNS.md has had to hold in anger:
//
//   "whoever arrives first creates the record, and everyone after that
//   overlays onto it. No source owns the domain. Each owns its own
//   fields."
//
// So nothing here touches a registrar field. Synergy says when a domain
// expires, who it is registered to and where it is delegated. This says
// where the website actually sits, which cPanel account it is, and what
// the zone says when we are the ones answering for it. The two meet on
// one record and neither overwrites the other, because
// `replaceImportedFieldsFromSource` replaces one source's entries only.
//
// Email posture is deliberately absent. SPF, DKIM and DMARC are
// EasyDMARC's fields, and reading the SPF line out of the zone here
// would be a third opinion about a question that already has an owner.

import { coerceImported } from './assetFieldSources.js';
import { domainKey, parentKeys, indexDomainAssets, ownerOf } from './registrarMatch.js';

// --- reading a zone ----------------------------------------------------------

// The handful of records worth putting on a documentation page. A zone
// has dozens; a person looking at a domain at 2am wants to know where the
// website is and where the mail goes.
//
// `records` is from asZoneRecords(): { name, type, ttl, data }.
export function summariseZone(domain, records = []) {
  const name = String(domain ?? '').trim().toLowerCase().replace(/\.$/, '');
  const rows = Array.isArray(records) ? records : [];
  const at = (type) => rows.filter((r) => r.type === type && r.name === name);

  // Round robin is normal, so this is a list rather than a value.
  const addresses = [...at('A'), ...at('AAAA')]
    .map((r) => r.data)
    .filter(Boolean);

  // An apex CNAME is not legal but a CNAME on the name we were asked
  // about certainly is, and it is the answer to "where does this point".
  const alias = at('CNAME').map((r) => r.data).filter(Boolean);

  // MX data is "<priority> <host>". Sorted by priority, because the
  // order they appear in the file means nothing.
  const mail = at('MX')
    .map((r) => {
      const parts = String(r.data ?? '').trim().split(/\s+/);
      const priority = Number(parts[0]);
      const host = (parts.slice(1).join(' ') || null)?.replace(/\.$/, '') ?? null;
      return { priority: Number.isFinite(priority) ? priority : null, host };
    })
    .filter((row) => row.host !== null)
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));

  const nameServers = at('NS')
    .map((r) => String(r.data ?? '').trim().replace(/\.$/, '').toLowerCase())
    .filter(Boolean)
    .sort();

  return {
    domain: name,
    addresses,
    alias,
    mail,
    nameServers,
    // Not the records themselves. A count is a fact about the zone; the
    // records are the zone, and they belong on the DNS screen rather
    // than smuggled into a summary.
    records: rows.length,
  };
}

// --- the fields written onto a domain ----------------------------------------

const HOSTING_DOMAIN_FIELDS = Object.freeze([
  {
    key: 'hosted_on',
    label: 'Hosted on',
    fieldType: 'text',
    section: 'Hosting',
    help: 'The server the website runs on, where that server is one of ours.',
    sourceFieldId: 'ip',
    from: (row) => {
      if (!row.account) return null;
      const ip = row.account.ip ?? null;
      if (!row.host) return ip;
      return ip ? `${row.host} (${ip})` : row.host;
    },
  },
  {
    key: 'cpanel_account',
    label: 'cPanel account',
    fieldType: 'text',
    section: 'Hosting',
    help: 'The username to look it up under in WHM.',
    sourceFieldId: 'user',
    from: (row) => row.account?.user ?? null,
  },
  {
    key: 'hosting_plan',
    label: 'Hosting plan',
    fieldType: 'text',
    section: 'Hosting',
    help: 'The cPanel package, which is what sets the quota.',
    sourceFieldId: 'plan',
    from: (row) => row.account?.plan ?? null,
  },
  {
    key: 'hosting_started',
    label: 'Hosting started',
    fieldType: 'date',
    section: 'Hosting',
    help: 'When the account was created on the server.',
    sourceFieldId: 'unix_startdate',
    from: (row) => row.account?.startedAt ?? null,
  },
  {
    key: 'hosting_suspended',
    label: 'Hosting suspended',
    fieldType: 'boolean',
    section: 'Hosting',
    help: 'Whether the server is refusing to serve it. The usual reason a site is down.',
    sourceFieldId: 'suspended',
    from: (row) => (row.account ? row.account.suspended === true : null),
  },
  {
    key: 'dns_zone_on',
    label: 'DNS zone answered by',
    fieldType: 'text',
    section: 'DNS',
    help: 'The server holding the zone file, where that server is one of ours. '
      + 'Blank means we are not the ones answering, not that there is no zone.',
    sourceFieldId: 'zone',
    from: (row) => (row.zone ? row.host : null),
  },
  {
    key: 'website_address',
    label: 'Website address',
    fieldType: 'text',
    section: 'DNS',
    help: 'What the zone says the bare domain points at.',
    sourceFieldId: 'A',
    from: (row) => {
      if (!row.zone) return null;
      const { addresses, alias } = row.zone;
      if (addresses.length > 0) return addresses.join(', ');
      if (alias.length > 0) return `${alias.join(', ')} (CNAME)`;
      return null;
    },
  },
  {
    key: 'mail_goes_to',
    label: 'Mail goes to',
    fieldType: 'text',
    section: 'DNS',
    help: 'The MX targets in priority order, as the zone has them.',
    sourceFieldId: 'MX',
    from: (row) => {
      if (!row.zone || row.zone.mail.length === 0) return null;
      return row.zone.mail.map((m) => m.host).join(', ');
    },
  },
]);

export function hostingFieldDefinitions() {
  return HOSTING_DOMAIN_FIELDS.map((f, index) => ({
    key: f.key,
    label: f.label,
    fieldType: f.fieldType,
    options: [],
    section: f.section,
    help: f.help,
    // Never required. A required field is a rule for the person filling
    // the form in, not a claim about what the server holds.
    required: false,
    position: index + 1,
  }));
}

// One domain's facts, in the shape the assets column already uses.
//
// Absent is not empty: a fact the server did not give us is left out of
// the object entirely rather than written as null, so the asset page can
// tell "WHM did not say" from "WHM said no". Because it is left out, a
// value written by an earlier read is not erased by a read that came
// back thinner.
//
// row is { host, account, zone } where account is from asAccounts() and
// zone is from summariseZone(). Either may be null: a DNS-only account
// has a zone and no website, and a domain can be hosted here with its
// zone somewhere else entirely.
export function hostingImportedFields(row = {}, { fetchedAt = null } = {}) {
  const out = {};
  for (const field of HOSTING_DOMAIN_FIELDS) {
    const value = field.from(row);
    const coerced = coerceImported(
      { key: field.key, label: field.label, fieldType: field.fieldType, options: [] },
      value,
    );
    if (!coerced.present) continue;
    out[field.key] = {
      value: coerced.value,
      raw: coerced.raw,
      source: 'whm',
      sourceFieldId: field.sourceFieldId,
      // The vendor's field name alone. The screen already says who the
      // source is.
      sourceLabel: field.sourceFieldId,
      ...(fetchedAt ? { fetchedAt } : {}),
      ...(coerced.problem ? { problem: coerced.problem } : {}),
    };
  }
  return out;
}

// --- lining the server up against what we have documented --------------------

// What the server holds, against the domains somebody has written down.
//
// assets    our domain assets      [{ id, name, clientId, clientName, ... }]
// accounts  from asAccounts()
// zones     zone names from asZones()
// host      the server's hostname, for the "hosted on" field
//
// A cPanel account's domain is matched by walking up its name the same
// way a certificate subject is, so an account created for
// `www.example.com.au` still finds the documented `example.com.au`. The
// walk only ever matches names somebody has actually documented.
export function matchHosting({ assets = [], accounts = [], zones = [], host = null } = {}) {
  const { byKey, notADomainName } = indexDomainAssets(assets);
  const zoneSet = new Set(
    (zones ?? []).map((z) => domainKey(z)).filter(Boolean),
  );

  const rows = [];
  for (const account of accounts ?? []) {
    const key = domainKey(account.domain);
    // An account whose domain is not a domain name is a real thing on a
    // real server, usually a temporary hostname. It is reported rather
    // than dropped.
    if (!key) {
      rows.push({
        ...account,
        key: null,
        unreadableName: account.domain ?? account.user,
        clientId: null,
        clientName: null,
        assetIds: [],
        tie: null,
        undocumented: true,
        hasZone: false,
      });
      continue;
    }

    let owner = { client: null, assets: [], tie: null };
    let matchedOn = null;
    for (const candidate of parentKeys(key)) {
      const found = ownerOf(byKey, candidate);
      if (found.assets.length > 0) {
        owner = found;
        matchedOn = candidate;
        break;
      }
    }

    rows.push({
      ...account,
      key,
      matchedOn,
      clientId: owner.client?.clientId ?? null,
      clientName: owner.client?.clientName ?? null,
      assetIds: owner.assets.map((a) => a.id),
      tie: owner.tie,
      undocumented: owner.assets.length === 0,
      hasZone: zoneSet.has(key),
    });
  }

  // Zones with no cPanel account behind them. A DNS-only package is
  // exactly this, and it is the case most likely to be forgotten: the
  // server answers for the domain and there is no website to remind
  // anybody that it does.
  const accountKeys = new Set(rows.map((r) => r.key).filter(Boolean));
  const zonesWithoutAccount = [...zoneSet]
    .filter((key) => !accountKeys.has(key))
    .map((key) => {
      const owner = ownerOf(byKey, key);
      return {
        key,
        domain: key,
        clientId: owner.client?.clientId ?? null,
        clientName: owner.client?.clientName ?? null,
        assetIds: owner.assets.map((a) => a.id),
        tie: owner.tie,
        undocumented: owner.assets.length === 0,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    host,
    accounts: rows,
    zonesWithoutAccount,
    notADomainName,
    counts: {
      accounts: rows.length,
      suspended: rows.filter((r) => r.suspended).length,
      joined: rows.filter((r) => r.clientId).length,
      undocumented: rows.filter((r) => r.undocumented).length,
      ties: rows.filter((r) => r.tie).length,
      zones: zoneSet.size,
      zonesWithoutAccount: zonesWithoutAccount.length,
    },
  };
}
