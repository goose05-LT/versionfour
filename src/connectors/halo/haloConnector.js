// The Halo connector. testConnection plus the reads the client list needs.
//
// Read only. VersionFour documents infrastructure, it does not change it,
// and there is no write path into Halo here by design.

import { createHaloClient, HaloError } from './haloClient.js';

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

  // GET /TopLevel needs a permission the client list does not, and Halo
  // answers 500 rather than 403 when it is missing. Every client record
  // already carries its own toplevel_id and toplevel_name, so the list is
  // derived from the clients when the endpoint is not available. The source
  // comes back with it, because a derived list only contains top levels that
  // have at least one client, and a screen must not imply otherwise.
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

  return { testConnection, listClients, listTopLevels, baseUrl: client.baseUrl };
}

// --- pure shaping, exported separately so it can be unit tested -------------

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
  for (const key of ['clients', 'client', 'toplevel', 'toplevels', 'records', 'data']) {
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
