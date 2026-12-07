// The Halo connector. testConnection plus the reads the client list needs.
//
// Read only. VersionFour documents infrastructure, it does not change it,
// and there is no write path into Halo here by design.

import { createHaloClient, HaloError } from './haloClient.js';
import { catalogueFromHaloType } from '../../domain/assetFieldSources.js';

// GET /Client returns record_count equal to the PAGE SIZE unless paginate is
// on, which is a trap worth stating in code as well as in the docs.
const PAGE_SIZE = 200;
// 1,501 clients at 200 a page is eight. Twenty five is a long way past the
// end and stops a paging bug turning into an endless loop.
const MAX_PAGES = 25;

export function createHaloConnector(config) {
  const client = createHaloClient(config);

  async function testConnection() {
    try {
      // Cheapest call that proves both the token and the API: one page of
      // one client. Counting is the point, not the record.
      const page = await client.get('/Client', {
        paginate: true,
        page_size: 1,
        page_no: 1,
        includeinactive: true,
      });
      const total = readTotal(page);
      return {
        ok: true,
        detail: total === null
          ? 'connected, client count not reported'
          : `connected, ${total} clients visible`,
      };
    } catch (err) {
      if (err instanceof HaloError) {
        return { ok: false, error: err.message, detail: err.detail };
      }
      return { ok: false, error: 'Halo connection failed', detail: err.message };
    }
  }

  // Every client, including inactive ones. A client going inactive is an
  // event VersionFour needs to notice rather than a row that disappears.
  async function listClients({ onPage = null } = {}) {
    const clients = [];
    let total = null;

    for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo += 1) {
      const page = await client.get('/Client', {
        paginate: true,
        page_size: PAGE_SIZE,
        page_no: pageNo,
        includeinactive: true,
      });

      const rows = readRows(page);
      if (total === null) total = readTotal(page);
      clients.push(...rows);

      // Log what was fetched and how many, never what came back.
      if (onPage) onPage({ pageNo, received: rows.length, soFar: clients.length, total });

      if (rows.length < PAGE_SIZE) break;
      if (total !== null && clients.length >= total) break;
    }

    return { clients, total: total ?? clients.length };
  }

  // One page of named matches, for the picker that joins our own company
  // to the Halo client that is us.
  //
  // Not the 1,501-row sweep: the thing being picked is one record somebody
  // already knows the name of, and it lives in a top level the import
  // deliberately excludes, so the imported set cannot offer it.
  async function searchClients(term, { limit = 25 } = {}) {
    const page = await client.get('/Client', {
      search: String(term ?? '').trim(),
      count: limit,
      includeinactive: true,
    });
    return readRows(page)
      .map((row) => ({
        haloId: Number.parseInt(row?.id, 10),
        name: typeof row?.name === 'string' ? row.name.trim() : '',
        topLevelName: typeof row?.toplevel_name === 'string' ? row.toplevel_name.trim() : null,
        inactive: row?.inactive === true,
      }))
      .filter((row) => Number.isFinite(row.haloId) && row.name !== '')
      .slice(0, limit);
  }

  // One client by id, to confirm that what an administrator picked is
  // really there before it is written down as who we are.
  async function getClient(haloId) {
    const row = await client.get(`/Client/${encodeURIComponent(haloId)}`);
    const id = Number.parseInt(row?.id, 10);
    if (!Number.isFinite(id)) return null;
    return {
      haloId: id,
      name: typeof row?.name === 'string' ? row.name.trim() : '',
      topLevelName: typeof row?.toplevel_name === 'string' ? row.toplevel_name.trim() : null,
      inactive: row?.inactive === true,
    };
  }

  // GET /TopLevel needs a permission the client list does not, and Halo
  // answers 500 rather than 403 when it is missing. Every client record
  // already carries its own toplevel_id and toplevel_name, so the list is
  // derived from the clients when the endpoint is not available. The source
  // comes back with it, because a derived list only contains top levels that
  // have at least one client, and a screen must not imply otherwise.
  // Sites page the same way clients do, and the wrapper key is "sites".
  async function listSites({ onPage = null } = {}) {
    const sites = [];
    let total = null;

    for (let pageNo = 1; pageNo <= MAX_PAGES * 2; pageNo += 1) {
      const page = await client.get('/Site', {
        paginate: true,
        page_size: PAGE_SIZE,
        page_no: pageNo,
        includeinactive: true,
      });
      const rows = readRows(page);
      if (total === null) total = readTotal(page);
      sites.push(...rows);
      if (onPage) onPage({ pageNo, received: rows.length, soFar: sites.length, total });
      if (rows.length < PAGE_SIZE) break;
      if (total !== null && sites.length >= total) break;
    }

    return { sites, total: total ?? sites.length };
  }

  // GET /Site carries 24 fields, GET /Site/{id} carries 76. The address and
  // the Ninja, ITGlue and Azure ids are only in the second, so the detail is
  // fetched for the sites being kept and no others: around 200 calls rather
  // than 1,762.
  async function getSiteDetails(siteIds, { onProgress = null, concurrency = 4 } = {}) {
    const details = new Map();
    const failed = [];
    const queue = [...siteIds];

    async function worker() {
      while (queue.length > 0) {
        const id = queue.shift();
        try {
          const detail = await client.get(`/Site/${id}`);
          if (detail) details.set(id, detail);
        } catch (err) {
          // Best effort: one site that will not load must not take the
          // import down, but it is reported rather than passed over.
          failed.push({ id, reason: err.message });
        }
        if (onProgress) onProgress({ done: details.size + failed.length, total: siteIds.length });
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, siteIds.length) }, worker));
    return { details, failed };
  }


  // GET /Asset caps page_size at 50 and ignores anything larger, so the
  // whole set is 235 pages. client_id filters server side, so the real
  // shape is one small sweep per imported client. toplevel_id is accepted
  // and silently ignored, which is worse than an error because it looks
  // like it worked.
  const ASSET_PAGE_SIZE = 50;

  async function listAssetsForClient(haloClientId) {
    const assets = [];
    for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo += 1) {
      const page = await client.get('/Asset', {
        paginate: true,
        page_size: ASSET_PAGE_SIZE,
        page_no: pageNo,
        includeinactive: true,
        client_id: haloClientId,
      });
      const rows = readRows(page);
      assets.push(...rows);
      if (rows.length < ASSET_PAGE_SIZE) break;
    }
    return assets;
  }

  // One sweep per client rather than one of everything. Best effort per
  // client: one client whose assets will not load must not take the whole
  // import down, but it is reported rather than passed over.
  async function listAssets(haloClientIds, { onProgress = null, concurrency = 3 } = {}) {
    const assets = [];
    const failed = [];
    const queue = [...(haloClientIds ?? [])];
    let done = 0;

    async function worker() {
      while (queue.length > 0) {
        const haloClientId = queue.shift();
        try {
          assets.push(...await listAssetsForClient(haloClientId));
        } catch (err) {
          failed.push({ haloClientId, reason: err.message });
        }
        done += 1;
        if (onProgress) onProgress({ done, total: (haloClientIds ?? []).length, soFar: assets.length });
      }
    }

    await Promise.all(Array.from(
      { length: Math.min(concurrency, (haloClientIds ?? []).length) },
      worker,
    ));
    return { assets, failed };
  }

  // The 59 asset types, which is what the mapping table maps FROM.
  async function listAssetTypes() {
    const page = await client.get('/AssetType');
    return readRows(page)
      .map((row) => ({
        id: row?.id === undefined || row?.id === null ? null : String(row.id),
        name: typeof row?.name === 'string' ? row.name.trim() : '',
      }))
      .filter((row) => row.id !== null && row.name !== '');
  }

  // The fields on one Halo asset type. This is the catalogue the mapping
  // screen offers, and it is cheap: one small call per type, no assets.
  //
  // GET /Asset does not return field values at all, so a value is a
  // request per asset. The exception is key_field, key_field2 and
  // key_field3, which arrive on the list call for nothing, and this is
  // what says which three fields those are.
  async function getAssetTypeFields(sourceTypeId) {
    const detail = await client.get(`/AssetType/${sourceTypeId}`, { includedetails: true });
    return catalogueFromHaloType(detail);
  }

  // Best effort per type: one type whose fields will not load must not
  // take the whole read down, but it is reported rather than passed over.
  async function readFieldCatalogue(sourceTypeIds, { onProgress = null, concurrency = 4 } = {}) {
    const fields = [];
    const failed = [];
    const queue = [...(sourceTypeIds ?? [])];
    const total = queue.length;
    let done = 0;

    async function worker() {
      while (queue.length > 0) {
        const id = queue.shift();
        try {
          fields.push(...await getAssetTypeFields(id));
        } catch (err) {
          failed.push({ sourceTypeId: String(id), reason: err.message });
        }
        done += 1;
        if (onProgress) onProgress({ done, total });
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
    return { fields, failed };
  }

  async function listTopLevels() {
    try {
      const page = await client.get('/TopLevel');
      const rows = topLevelsFromEndpoint(page);
      if (rows.length > 0) return { topLevels: rows, source: 'endpoint' };
    } catch {
      // Fall through and derive them.
    }
    const { clients } = await listClients();
    return { topLevels: topLevelsFromClients(clients), source: 'clients' };
  }

  // Halo keeps its dropdown values in numbered lookup tables. 33 is Customer
  // Type and 89 is Customer Relationships, read from the live tenant on
  // 19/11/2026 by scanning for the table whose ids matched the values on the
  // client records. GET /CustomerType does not exist.
  const LOOKUPS = { customerType: 33, relationship: 89 };

  async function listLookup(lookupId) {
    const page = await client.get('/Lookup', { lookupid: lookupId });
    return readRows(page)
      .map((row) => ({
        id: Number.parseInt(row?.id, 10),
        name: typeof row?.name === 'string' ? row.name.trim() : '',
      }))
      .filter((row) => Number.isFinite(row.id) && row.name !== '' && row.name !== 'N/A');
  }

  // Everything the filter editor needs, from one sweep of the clients plus
  // two small lookups. Best effort on the lookups: a filter that cannot show
  // names is worse than one that shows them, but not a reason to fail.
  async function listFilterOptions() {
    const { clients } = await listClients();
    const [customerTypes, relationships] = await Promise.all([
      listLookup(LOOKUPS.customerType).catch(() => []),
      listLookup(LOOKUPS.relationship).catch(() => []),
    ]);

    return {
      topLevels: topLevelsFromClients(clients),
      customerTypes: withCounts(customerTypes, clients, (c) => [c.customertype]),
      relationships: withCounts(relationships, clients,
        (c) => (c.customer_relationship ?? []).map((r) => r.id)),
      source: 'clients',
    };
  }

  // The two Halo lookups that name a contract. Found by asking /Lookup for
  // every lookup at once and searching the result, because no endpoint we can
  // reach names them directly. Per-instance configuration, so they are read
  // live rather than copied into this file.
  const CONTRACT_TYPE_LOOKUP = 28;
  const AGREEMENT_SUBTYPE_LOOKUP = 76;

  async function readLookup(lookupId) {
    try {
      const page = await client.get('/Lookup', { lookupid: lookupId });
      const rows = readRows(page);
      const byId = new Map();
      for (const row of rows) {
        if (row?.id === undefined || row?.id === null) continue;
        byId.set(Number(row.id), String(row.name ?? '').trim() || null);
      }
      return byId;
    } catch {
      // A lookup we cannot read means the ids moved or the scope changed.
      // The caller shows the bare number and says the name could not be
      // read, which beats inventing one.
      return new Map();
    }
  }

  async function listAgreementLookups() {
    const [types, subtypes] = await Promise.all([
      readLookup(CONTRACT_TYPE_LOOKUP),
      readLookup(AGREEMENT_SUBTYPE_LOOKUP),
    ]);
    return { types, subtypes };
  }

  // Client agreements, which Halo calls contracts. Read-only.
  //
  // Checked against Halo's own contract screen on 21/11/2026, because the
  // field names do not say what the screen says:
  //
  //   Contract Type      billingdescription, through lookup 28
  //   Agreement Subtype  subtype, through lookup 76
  //   Labour Type        contracttype_name, which reads Fixed or Pre-Pay
  //
  // The first version of this mapped on contracttype_name and was wrong.
  async function listContracts({ includeInactive = false } = {}) {
    const [page, lookups] = await Promise.all([
      client.get('/ClientContract', { count: 2000, includeinactive: includeInactive }),
      listAgreementLookups(),
    ]);
    const rows = readRows(page);

    const numberOrNull = (value) => (
      value === null || value === undefined || value === '' ? null : Number(value)
    );

    // Shaped down to what this feature uses. The rest of a contract is
    // billing detail VersionFour has no business holding.
    return rows.map((row) => {
      const typeId = numberOrNull(row.billingdescription);
      const subtypeId = numberOrNull(row.subtype);
      return {
        haloId: row.id,
        clientHaloId: row.client_id ?? null,
        agreementTypeId: typeId,
        agreementType: typeId === null ? null : (lookups.types.get(typeId) ?? null),
        agreementSubtype: subtypeId,
        agreementSubtypeName: subtypeId === null ? null : (lookups.subtypes.get(subtypeId) ?? null),
        // Kept because it is genuinely useful and is what the old code
        // mistook for the contract type.
        labourType: row.contracttype_name ?? null,
        active: contractIsLive(row),
        expired: row.expired === true,
        endDate: row.end_date ?? null,
        status: row.contract_status ?? null,
      };
    });
  }

  // The same agreements in the shape every PSA connector answers in, so the
  // plan to agreement map can be written once rather than once per vendor.
  async function listAgreements({ includeInactive = false } = {}) {
    return asAgreements(await listContracts({ includeInactive }));
  }

  // Lindentech's own staff, as Halo knows them. Read-only, and it never
  // writes a person into VersionFour: see src/users/agentSyncService.js.
  //
  // /Agent answers with a plain array rather than the paged wrapper the
  // client and site endpoints use, and there are tens of agents rather than
  // thousands, so there is nothing to page. Disabled agents are asked for on
  // purpose: somebody who has left Halo but still has an account here is the
  // single most useful thing this sync can tell anyone.
  async function listAgents() {
    const payload = await client.get('/Agent', {
      includeenabled: true,
      includedisabled: true,
      includeunassigned: false,
    });
    return readRows(payload);
  }

  // A client's own people. Per client rather than a sweep: Halo holds
  // 29,878 of these across 1,550 clients and VersionFour manages 65, so
  // asking for the ones wanted is 65 calls and asking for all of them is
  // 299 pages of mostly somebody else's contacts.
  async function listUsersForClient(haloClientId, { includeInactive = true } = {}) {
    const page = await client.get('/Users', {
      client_id: haloClientId,
      includeinactive: includeInactive,
      count: 2000,
    });
    return readRows(page);
  }

  // The same, across many clients, best effort. One client whose contacts
  // will not load must not take the import down, and must not pass
  // unnoticed either.
  async function listUsersForClients(haloClientIds, { onProgress = null, concurrency = 4 } = {}) {
    const byClient = new Map();
    const failed = [];
    const queue = [...haloClientIds];

    async function worker() {
      while (queue.length > 0) {
        const id = queue.shift();
        try {
          byClient.set(id, await listUsersForClient(id));
        } catch (err) {
          failed.push({ haloClientId: id, reason: err.message });
        }
        if (onProgress) onProgress({ done: byClient.size + failed.length, total: haloClientIds.length });
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()),
    );
    return { byClient, failed };
  }

  return {
    testConnection,
    listClients,
    searchClients,
    getClient,
    listAgents,
    listUsersForClient,
    listUsersForClients,
    listContracts,
    listAgreements,
    listAgreementLookups,
    listSites,
    getSiteDetails,
    listAssets,
    listAssetsForClient,
    listAssetTypes,
    getAssetTypeFields,
    readFieldCatalogue,
    listTopLevels,
    listLookup,
    listFilterOptions,
    baseUrl: client.baseUrl,
  };
}

// --- pure shaping, exported separately so it can be unit tested -------------

// Whether a Halo contract is running now, which is not what Halo's `active`
// says. Measured against the live tenant on 07/12/2026: HEL004, which ended
// on 16/09/2026, comes back as active true, expired true, status Expired.
// `active` means the record has not been archived.
//
// Five of Lindentech's own clients were in exactly that state, every one of
// them because they had moved to a new agreement, so reading `active` alone
// would have put each of them back on the plan they had just left. Liveness
// is `expired`, confirmed by the status word.
export function contractIsLive(row = {}) {
  return row.active === true
    && row.expired !== true
    && String(row.contract_status ?? '').trim().toLowerCase() !== 'expired';
}

// Halo contracts in the shape every PSA connector answers in.
//
// The contract this fulfils, which the next PSA connector implements too:
//
//   externalId        the agreement's own id over there, as text
//   clientExternalId  the client's id over there, as text
//   typeKey           what kind of agreement, as text
//   typeName          its name, or null where the PSA will not say
//   subtypeKey        the plan-bearing subdivision, as text, or null
//   subtypeName       its name, or null
//   active, status
//
// Keys are text here and integers in listContracts, because Halo numbers its
// lookups and another PSA need not: ConnectWise numbers agreement types,
// Autotask numbers contract categories, and nothing says the one after that
// will. A key that is a string everywhere is one less cast at every join,
// which is the rule client_links already follows for external ids.
//
// A key of 0 is a real key in Halo and survives. Only null and undefined
// become null, because "no subtype" is a mapping in its own right.
export function asAgreements(contracts = []) {
  const key = (value) => (value === null || value === undefined || value === '' ? null : String(value));
  return contracts.map((row) => {
    const typeKey = key(row.agreementTypeId);
    const subtypeKey = key(row.agreementSubtype);
    return {
      externalId: key(row.haloId),
      clientExternalId: key(row.clientHaloId),
      typeKey,
      // A name for a key that is not there names nothing. Dropped rather
      // than shown, so the screen cannot read as though a subtype exists.
      typeName: typeKey === null ? null : (row.agreementType ?? null),
      subtypeKey,
      subtypeName: subtypeKey === null ? null : (row.agreementSubtypeName ?? null),
      // Running now, not merely on file. An agreement that has ended is
      // carried through rather than dropped, because "they used to be on
      // Premium" is a different fact from "they were never on anything".
      active: row.active === true,
      endDate: row.endDate ?? null,
      status: row.status ?? null,
    };
  });
}

export function topLevelsFromEndpoint(payload) {
  return readRows(payload)
    .map((row) => ({
      id: Number.parseInt(row?.id, 10),
      name: typeof row?.name === 'string' ? row.name.trim() : '',
      clientCount: null,
    }))
    .filter((row) => Number.isFinite(row.id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Derived from the clients themselves. Carries a count, which the endpoint
// version cannot give, and which is what actually helps somebody tune a
// filter against 1,501 rows.
// A lookup option nobody has a client for is noise on a filter screen, and a
// count is what actually tells somebody whether ticking it will do anything.
// Options with no clients are kept, with a count of 0, because absent is not
// empty and a missing option looks like Halo does not have it.
export function withCounts(options, clients, idsOf) {
  const counts = new Map();
  for (const client of clients ?? []) {
    for (const id of idsOf(client) ?? []) {
      const n = Number.parseInt(id, 10);
      if (!Number.isFinite(n)) continue;
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  return options
    .map((option) => ({ ...option, clientCount: counts.get(option.id) ?? 0 }))
    .sort((a, b) => b.clientCount - a.clientCount || a.name.localeCompare(b.name));
}

export function topLevelsFromClients(clients) {
  const byId = new Map();
  for (const row of clients ?? []) {
    const id = Number.parseInt(row?.toplevel_id, 10);
    if (!Number.isFinite(id)) continue;
    const name = typeof row?.toplevel_name === 'string' ? row.toplevel_name.trim() : '';
    const current = byId.get(id);
    if (current) {
      current.clientCount += 1;
      if (!current.name && name) current.name = name;
      continue;
    }
    byId.set(id, { id, name, clientCount: 1 });
  }
  return [...byId.values()].sort((a, b) => b.clientCount - a.clientCount);
}

// Halo returns either a bare array or an object wrapping one, depending on
// the endpoint and whether paginate is on.
export function readRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['clients', 'client', 'sites', 'site', 'toplevel', 'toplevels', 'records', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  // Fall back to the first array-valued property rather than silently
  // returning nothing when Halo renames its wrapper.
  const firstArray = Object.values(payload).find((value) => Array.isArray(value));
  return Array.isArray(firstArray) ? firstArray : [];
}

// With paginate=true this is the true total. Without it, it is the page
// size, which is why nothing in this file ever calls /Client without it.
export function readTotal(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const value = payload.record_count ?? payload.recordCount ?? null;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

export { HaloError };
