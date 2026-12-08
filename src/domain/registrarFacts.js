// What the registrar says about one domain, and what is wrong with it.
// Pure: no database, no network.
//
// Two jobs, and they belong together because they read the same row.
//
//   the fields    which of Synergy's facts become fields on the client's
//                 domain asset, and under what key
//   the issues    which of those facts are a problem a person should see
//
// Glyn, 08/12/2026: "I would also like some more information on the
// domains, like is auto renew enabled or not, as if it is not if will
// flag as an issue."
//
// The honest part of that is the word "unknown". On the live account on
// 08/12/2026, 233 of 347 domains came back with real detail and 114 came
// back as a name and nothing else. For those 114 we do not know whether
// auto renew is on, and the one thing this must never do is draw that
// the same as off. readFlag in the connector already returns null rather
// than false for an unreadable flag; everything here keeps that null
// intact all the way to the screen.

import { coerceImported } from './assetFieldSources.js';

// --- the fields --------------------------------------------------------------
//
// Fixed keys, not generated ones. A key is what a value is stored under,
// so these have to be the same keys next month as this month, and
// uniqueKey() would quietly make expires_on_2 the second time somebody
// had a field called Expiry.
//
// sourceFieldId is Synergy's own name for the field, because the system
// of record is named on screen and "domain_expiry" is a thing a person
// can go and look at over there.
export const REGISTRAR_DOMAIN_FIELDS = Object.freeze([
  {
    key: 'expires_on',
    label: 'Expires on',
    fieldType: 'date',
    section: 'Registration',
    help: 'When the registration lapses if it is not renewed.',
    sourceFieldId: 'domain_expiry',
    from: (row) => row.expiresOn ?? row.expiresOnRaw ?? null,
  },
  {
    key: 'auto_renew',
    label: 'Auto renew',
    fieldType: 'boolean',
    section: 'Registration',
    help: 'Whether the registrar renews it without anybody asking.',
    sourceFieldId: 'autoRenew',
    from: (row) => row.autoRenew,
  },
  {
    key: 'registrar',
    label: 'Registrar',
    fieldType: 'text',
    section: 'Registration',
    help: 'Who holds the registration.',
    sourceFieldId: 'provider',
    from: () => 'Synergy Wholesale',
  },
  {
    key: 'registrar_status',
    label: 'Registrar status',
    fieldType: 'text',
    section: 'Registration',
    help: 'What the registrar calls the state of this registration.',
    sourceFieldId: 'domain_status',
    from: (row) => row.status,
  },
  {
    key: 'id_protect',
    label: 'ID protection',
    fieldType: 'boolean',
    section: 'Registration',
    help: 'Whether the registrant details are hidden in the public record.',
    sourceFieldId: 'idProtect',
    from: (row) => row.idProtect,
  },
  {
    key: 'name_servers',
    label: 'Name servers',
    fieldType: 'longtext',
    section: 'DNS',
    help: 'The nameservers the registry is pointing at, one per line.',
    sourceFieldId: 'nameServers',
    from: (row) => (Array.isArray(row.nameServers) && row.nameServers.length
      ? row.nameServers.join('\n')
      : null),
  },
  {
    key: 'dns_configuration',
    label: 'DNS configuration',
    fieldType: 'text',
    section: 'DNS',
    help: 'What the registrar is doing with DNS for this domain.',
    sourceFieldId: 'dnsConfigName',
    from: (row) => row.dnsConfigName,
  },
]);

// And the same for a certificate.
//
// A certificate reaches a client through its domain and through nothing
// else, so by the time one of these is written somebody has already
// decided whose it is. These are the facts about the certificate itself,
// which is a different question from where it is installed: that is one
// row per place, in certificate_installations, because a wildcard on a
// load balancer and two web servers needs a note for each.
//
// The common name is deliberately not here. It is the asset's name.
export const REGISTRAR_CERTIFICATE_FIELDS = Object.freeze([
  {
    key: 'expires_on',
    label: 'Expires on',
    fieldType: 'date',
    section: 'Certificate',
    help: 'When browsers start refusing it.',
    sourceFieldId: 'expireDate',
    from: (row) => row.expiresOn ?? row.expiresOnRaw ?? null,
  },
  {
    key: 'certificate_status',
    // Not 'Status'. The asset record has one of those already, and two
    // columns of that name beside each other is how a page stops being
    // believed. See migration 061.
    label: 'Supplier status',
    fieldType: 'text',
    section: 'Certificate',
    help: 'What the supplier calls the state of this certificate.',
    sourceFieldId: 'status',
    from: (row) => row.status,
  },
  {
    key: 'wildcard',
    label: 'Wildcard',
    fieldType: 'boolean',
    section: 'Certificate',
    help: 'Whether it covers every subdomain rather than one host.',
    sourceFieldId: 'commonName',
    from: (row) => (row.wildcard === true || row.wildcard === false ? row.wildcard : null),
  },
  {
    key: 'issued_on',
    label: 'Issued on',
    fieldType: 'date',
    section: 'Certificate',
    help: 'When it came into force.',
    sourceFieldId: 'startDate',
    from: (row) => row.startsOn,
  },
  {
    key: 'supplied_by',
    label: 'Supplied by',
    fieldType: 'text',
    section: 'Certificate',
    help: 'Who it was bought through.',
    sourceFieldId: 'provider',
    from: () => 'Synergy Wholesale',
  },
  {
    key: 'supplier_reference',
    label: 'Supplier reference',
    fieldType: 'text',
    section: 'Certificate',
    help: 'What the supplier calls this certificate, for looking it up over there.',
    sourceFieldId: 'certID',
    from: (row) => row.externalId,
  },
]);

export const REGISTRAR_FIELD_SETS = Object.freeze({
  domain: REGISTRAR_DOMAIN_FIELDS,
  ssl_certificate: REGISTRAR_CERTIFICATE_FIELDS,
});

// The definitions as the field store wants them, with nothing of ours
// that it does not understand.
export function registrarFieldDefinitions(kind = 'domain') {
  return (REGISTRAR_FIELD_SETS[kind] ?? []).map((f, index) => ({
    key: f.key,
    label: f.label,
    fieldType: f.fieldType,
    options: [],
    section: f.section,
    help: f.help,
    // Never required. A required field is a rule for the person filling
    // the form in, not a claim about what the registrar holds.
    required: false,
    position: index + 1,
  }));
}

// One domain's facts, in the shape the assets column already uses.
//
// Absent is not empty, twice over. A fact Synergy did not give us is
// left out of the object entirely rather than written as null, so the
// asset page can tell "the registrar did not say" from "the registrar
// said no". And because it is left out, a value written by an earlier
// read is not silently erased by a read that came back thinner: the
// merge in the store keeps what it is not told about.
//
// Every value goes through the same coercion the Halo import uses, so a
// date the registrar sends in a shape we cannot read is carried as the
// text they sent with a problem on it, rather than dropped or guessed
// at. Synergy send ISO dates today. Today is not a guarantee.
export function registrarImportedFields(row = {}, { fetchedAt = null, kind = 'domain' } = {}) {
  const out = {};
  for (const field of REGISTRAR_FIELD_SETS[kind] ?? []) {
    const value = field.from(row);
    const coerced = coerceImported(
      { key: field.key, label: field.label, fieldType: field.fieldType, options: [] },
      value,
    );
    if (!coerced.present) continue;
    out[field.key] = {
      value: coerced.value,
      raw: coerced.raw,
      source: 'synergy',
      sourceFieldId: field.sourceFieldId,
      // The vendor's field name alone. The screen already says who the
      // source is, so putting "Synergy Wholesale" here too drew "from
      // Synergy Wholesale, Synergy Wholesale, domain_expiry".
      sourceLabel: field.sourceFieldId,
      ...(fetchedAt ? { fetchedAt } : {}),
      ...(coerced.problem ? { problem: coerced.problem } : {}),
    };
  }
  return out;
}

// --- the issues --------------------------------------------------------------

// Words a registrar uses for a registration that has already gone wrong.
// Matched as substrings because registries disagree about punctuation:
// "redemptionPeriod", "REDEMPTION_PERIOD" and "Redemption Period" are
// the same bad news.
const BROKEN_STATUS = Object.freeze([
  { word: 'redemption', label: 'In redemption', detail: 'It has lapsed and is in the redemption period. Recovering it costs a redemption fee, and after that it is gone.' },
  { word: 'pendingdelete', label: 'Pending delete', detail: 'The registry is about to release it. There is no renewing it from here.' },
  { word: 'expired', label: 'Expired at the registrar', detail: 'The registrar is reporting this registration as expired.' },
  { word: 'suspended', label: 'Suspended', detail: 'The registrar has suspended it.' },
]);

function statusWord(row) {
  return String(row?.status ?? '').toLowerCase().replace(/[^a-z]/g, '');
}

export function daysUntil(iso, today = new Date()) {
  if (!iso) return null;
  const then = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(then)) return null;
  const now = Date.parse(`${today.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((then - now) / 86400000);
}

// What is wrong with this domain, worst first.
//
// The rule that keeps the list worth reading: an expiry date is only an
// issue when renewal is not guaranteed. 16 domains expire within 60 days
// on the live account and 15 of them renew themselves, so flagging every
// near expiry would bury the one that does not under fourteen that are
// working exactly as intended. Auto renew off is the finding. The date
// is how urgent it makes it.
export function domainIssues(row = {}, today = new Date()) {
  const issues = [];

  // Already gone wrong. These stand whatever auto renew says, because
  // the renewal that was meant to happen did not.
  const word = statusWord(row);
  for (const broken of BROKEN_STATUS) {
    if (word.includes(broken.word)) {
      issues.push({ key: broken.word, severity: 'bad', label: broken.label, detail: broken.detail });
      break;
    }
  }

  const days = daysUntil(row.expiresOn, today);
  if (days !== null && days < 0 && !issues.length) {
    issues.push({
      key: 'expired',
      severity: 'bad',
      label: 'Expired',
      detail: `The registrar's own expiry date was ${Math.abs(days)} days ago.`,
    });
  }

  if (row.detailsMissing) {
    // One issue, not seven. The registrar listed the name and told us
    // nothing else, so every fact about it is unknown, and saying so
    // once is the honest version of saying it about each field.
    issues.push({
      key: 'no-detail',
      severity: 'warn',
      label: 'The registrar told us nothing about it',
      detail: 'No status, no expiry, no nameservers and no renewal setting. Worth asking the registrar what this record is.',
    });
    return issues;
  }

  if (row.autoRenew === false) {
    // Urgency from the date, the finding from the flag.
    const soon = days !== null && days <= 90;
    issues.push({
      key: 'auto-renew-off',
      severity: soon ? 'bad' : 'warn',
      label: 'Auto renew is off',
      detail: days === null
        ? 'Somebody has to renew this by hand, and the registrar did not give an expiry date to say when.'
        : (days < 0
          ? 'Auto renew is off and it has already lapsed.'
          : `Somebody has to renew this by hand, in ${days} days.`),
    });
  } else if (row.autoRenew === null || row.autoRenew === undefined) {
    // Never drawn as off. "We cannot tell whether this renews itself" is
    // not "it does not", and the difference is somebody's domain.
    issues.push({
      key: 'auto-renew-unknown',
      severity: 'warn',
      label: 'Auto renew unknown',
      detail: 'The registrar did not say whether this renews itself, so nobody should assume it does.',
    });
  }

  return issues;
}

const WORST = Object.freeze({ bad: 0, warn: 1 });

export function worstSeverity(issues = []) {
  if (issues.some((i) => i.severity === 'bad')) return 'bad';
  if (issues.length) return 'warn';
  return null;
}

// Every flagged domain, worst first, then soonest, then by name, so the
// top of the list is the thing to do something about today.
export function flagDomains(rows = [], today = new Date()) {
  const flagged = [];
  const counts = { bad: 0, warn: 0, autoRenewOff: 0, autoRenewUnknown: 0, noDetail: 0 };

  for (const row of rows) {
    const issues = domainIssues(row, today);
    if (issues.length === 0) continue;
    const severity = worstSeverity(issues);
    counts[severity] += 1;
    if (issues.some((i) => i.key === 'auto-renew-off')) counts.autoRenewOff += 1;
    if (issues.some((i) => i.key === 'auto-renew-unknown')) counts.autoRenewUnknown += 1;
    if (issues.some((i) => i.key === 'no-detail')) counts.noDetail += 1;
    flagged.push({ ...row, issues, severity });
  }

  flagged.sort((a, b) => {
    const bySeverity = WORST[a.severity] - WORST[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const da = daysUntil(a.expiresOn, today);
    const db = daysUntil(b.expiresOn, today);
    if (da !== db) {
      if (da === null) return 1;
      if (db === null) return -1;
      return da - db;
    }
    return String(a.name ?? '').localeCompare(String(b.name ?? ''));
  });

  return { flagged, counts };
}
