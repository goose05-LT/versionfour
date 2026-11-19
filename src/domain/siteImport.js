// Sites, planned the same way clients are and with the same rules about
// what a sync may not do. Pure: no database, no network.
//
// There is no separate site filter. A site is imported when its client is,
// and left out when its client is. One filter, one place to change it, and
// no way to end up with sites whose client nobody imported.

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function textOrNull(value) {
  if (typeof value === 'number') return value === 0 ? null : String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function intOrNull(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

// Halo gives delivery_address and invoice_address, both the same shape.
// Lines 2 to 4 are suburb, city and state in the records sampled, but they
// are not labelled that way, so they are not renamed here. Guessing which
// line is the suburb is exactly the sort of invention that makes a
// documentation platform untrustworthy.
export function normaliseAddress(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const lines = ['line1', 'line2', 'line3', 'line4']
    .map((key) => textOrNull(raw[key]))
    .filter((line) => line !== null);
  const postcode = textOrNull(raw.postcode);
  if (lines.length === 0 && postcode === null) return {};
  return { lines, postcode };
}

export function formatAddress(address) {
  if (!address || !Array.isArray(address.lines) || address.lines.length === 0) return null;
  const tail = address.postcode ? `${address.lines.join(', ')} ${address.postcode}` : address.lines.join(', ');
  return tail;
}

// `list` is a record from GET /Site. `detail` is GET /Site/{id} when it has
// been fetched, and null when it has not. The two are kept apart so the
// caller can see which fields came from where.
export function normaliseHaloSite(list, detail = null) {
  if (!list || typeof list !== 'object') return null;
  const haloId = intOrNull(list.id);
  if (haloId === null) return null;

  const source = detail ?? list;
  const address = normaliseAddress(source.delivery_address ?? source.invoice_address);

  return {
    haloId,
    haloClientId: intOrNull(list.client_id),
    name: cleanName(list.name),
    haloInactive: list.inactive === true,
    stopped: intOrNull(list.stopped),
    phone: textOrNull(list.phonenumber),
    timezone: textOrNull(list.timezone),
    itglueId: textOrNull(source.itglue_id),
    ninjaId: textOrNull(source.ninjarmmid),
    azureTenantId: textOrNull(source.azuretenantid),
    address,
    hasDetail: detail !== null,
    body: {
      clientName: cleanName(list.client_name),
      clientSiteName: cleanName(list.clientsite_name),
      slaId: intOrNull(list.sla_id),
      colour: textOrNull(list.colour),
      emailDomain: textOrNull(source.emaildomain),
      accountsId: textOrNull(source.accountsid),
      isStockLocation: source.isstocklocation === true,
      isInvoiceSite: source.isinvoicesite === true,
      // Other systems Halo already knows about this site. Carried even
      // though nothing reads them yet, the same way itglue_id was.
      externalIds: {
        connectwise: textOrNull(source.connectwiseid),
        autotask: textOrNull(source.autotaskid),
        datto: textOrNull(source.datto_id),
        auvik: textOrNull(source.auvik_id),
        syncro: textOrNull(source.syncroid),
        atera: textOrNull(source.ateraid),
        servicenow: textOrNull(source.servicenowid),
        hubspot: textOrNull(source.hubspot_id),
      },
    },
  };
}

export function statusFor(site) {
  return site.haloInactive ? 'inactive' : 'active';
}

// What GET /Site carries. Safe to compare on any run.
const FROM_LIST = [
  'name', 'haloClientId', 'haloInactive', 'stopped', 'phone', 'timezone',
];

// What only GET /Site/{id} carries. Comparing these on a run that skipped
// the detail call would report every one as cleared, and an apply would then
// wipe the Ninja and ITGlue links that phases 3 and 7 are built on. This is
// the "absent is not empty" rule in its most damaging form: the import does
// not know these values, which is not the same as Halo not having them.
const FROM_DETAIL = ['itglueId', 'ninjaId', 'azureTenantId'];

export function changesBetween(existing, incoming) {
  const changes = [];
  const compare = (field) => {
    const before = existing?.[field] ?? null;
    const after = incoming?.[field] ?? null;
    if (before !== after) changes.push({ field, before, after });
  };

  for (const field of FROM_LIST) compare(field);

  if (incoming.hasDetail) {
    for (const field of FROM_DETAIL) compare(field);
    const before = formatAddress(existing?.address);
    const after = formatAddress(incoming.address);
    if (before !== after) changes.push({ field: 'address', before, after });
  }

  const nextStatus = statusFor(incoming);
  if (existing && existing.status !== 'archived' && existing.status !== nextStatus) {
    changes.push({ field: 'status', before: existing.status, after: nextStatus });
  }
  return changes;
}

// clientsByHaloId: the clients that are being kept, after the client filter.
// A site whose client is not in there is excluded, and says so.
export function planSiteImport(haloSites, existingSites = [], clientsByHaloId = new Map(), details = new Map()) {
  const byHaloId = new Map(
    existingSites.filter((s) => s.haloId !== null && s.haloId !== undefined)
      .map((s) => [s.haloId, s]),
  );

  const create = [];
  const update = [];
  const unchanged = [];
  const excluded = [];
  const blocked = [];
  const seen = new Set();

  for (const raw of haloSites ?? []) {
    const site = normaliseHaloSite(raw, details.get(intOrNull(raw?.id)) ?? null);
    if (!site) {
      excluded.push({ site: null, reason: 'record has no usable id' });
      continue;
    }

    const client = clientsByHaloId.get(site.haloClientId);
    if (!client) {
      excluded.push({ site, reason: 'its client is not imported' });
      continue;
    }

    seen.add(site.haloId);
    const current = byHaloId.get(site.haloId);
    const withClient = { ...site, clientId: client.id, clientName: client.name };

    if (!current) {
      create.push({ site: withClient, status: statusFor(site) });
      continue;
    }
    if (current.status === 'archived') {
      blocked.push({ site: withClient, current, reason: 'archived here, still in Halo' });
      continue;
    }
    const changes = changesBetween(current, site);
    if (changes.length === 0) {
      unchanged.push({ site: withClient, current });
      continue;
    }
    update.push({ site: withClient, current, changes, status: statusFor(site) });
  }

  // Never deleted. A site can vanish from the list because its client fell
  // out of the filter, which is not the same fact as the site going away.
  const missing = existingSites
    .filter((s) => s.haloId !== null && s.haloId !== undefined && !seen.has(s.haloId))
    .filter((s) => s.status !== 'archived')
    .map((current) => ({ current, reason: 'in VersionFour but not in the filtered Halo set' }));

  return {
    create,
    update,
    unchanged,
    excluded,
    blocked,
    missing,
    counts: {
      fetched: (haloSites ?? []).length,
      create: create.length,
      update: update.length,
      unchanged: unchanged.length,
      excluded: excluded.length,
      blocked: blocked.length,
      missing: missing.length,
    },
  };
}

// Which site ids are worth a detail call: the ones whose client is being
// kept. 204 calls rather than 1,762.
export function siteIdsNeedingDetail(haloSites, clientsByHaloId) {
  return (haloSites ?? [])
    .filter((s) => clientsByHaloId.has(intOrNull(s?.client_id)))
    .map((s) => intOrNull(s?.id))
    .filter((id) => id !== null);
}
