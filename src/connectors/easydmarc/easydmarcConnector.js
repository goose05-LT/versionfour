// The EasyDMARC connector. testConnection plus the reads the Security
// section and the Domains section need.
//
// Read only, enforced by the allow list in easydmarcClient.js rather
// than by the verb, because EasyDMARC uses POST for reads.
//
// 25/11/2026: an EasyDMARC ORGANISATION is not a client. Lindentech's
// account holds two organisations, both called Lindentech, and every
// client's domains sit underneath them in a DOMAIN GROUP named after
// the client. BOURKES holds bourkes.com.au; CORE LITHIUM holds
// coreexploration.com.au, which is also why matching on domain names
// alone would not have worked.
//
// So the thing that belongs to a client is a domain group, and the
// reads are shaped around that. It is also much cheaper: all of a
// client's domains arrive in the one call that fetches the
// organisation's, rather than one call per client.

import { createEasyDmarcClient, EasyDmarcError } from './easydmarcClient.js';
import { totalFrom } from '../../domain/domainAuthentication.js';

// The maximum the shared pageSize parameter allows. Always sent:
// pageSize defaults to 20 in the getting started guide and to 1 in the
// OpenAPI document for /v1/domains/overview.
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

// How far back the compliance figures look. Thirty days is what the
// EasyDMARC dashboard shows by default, and the window is stored with
// the reading so the percentage can be read honestly.
const WINDOW_DAYS = 30;

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

// The two published envelopes, since the spec and the guide disagree.
function rowsOf(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

export function createEasyDmarcConnector(config) {
  const client = createEasyDmarcClient(config);

  async function testConnection() {
    try {
      // The cheapest call that both proves the credential and names
      // what it belongs to, and says whether the partner is a RESELLER
      // or a STANDARD one.
      const payload = await client.get('/v1/partners/me');
      const name = payload?.name ?? null;
      const type = payload?.partnerType ? String(payload.partnerType).toLowerCase() : null;
      if (!name) return { ok: true, detail: 'connected, partner not reported' };
      return { ok: true, detail: `connected to ${name}${type ? `, ${type}` : ''}` };
    } catch (err) {
      if (err instanceof EasyDmarcError) {
        return { ok: false, error: err.message, detail: err.detail };
      }
      return { ok: false, error: 'EasyDMARC connection failed', detail: err.message };
    }
  }

  async function paged(method, path, { params = {}, body = null, onPage = null } = {}) {
    const rows = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const payload = method === 'GET'
        ? await client.get(path, { ...params, page, pageSize: PAGE_SIZE, limit: PAGE_SIZE })
        : await client.post(path, { ...body, page, pageSize: PAGE_SIZE });

      const batch = rowsOf(payload);
      rows.push(...batch);
      // What was fetched and how many, never what came back.
      if (onPage) onPage({ page, received: batch.length, soFar: rows.length });

      const total = totalFrom(payload);
      if (batch.length < PAGE_SIZE) break;
      if (total !== null && rows.length >= total) break;
    }
    return rows;
  }

  // The partner's organisations. Lindentech has two, both its own, so
  // this is not the client list. It is the list of places to go looking
  // for domain groups.
  async function listOrganisations({ onPage = null } = {}) {
    const rows = await paged('GET', '/v1/organizations', { onPage });
    return rows.map((org) => ({ id: String(org.id), name: org.name ?? null }));
  }

  // Every domain group across every organisation. THIS is the client
  // list, as far as EasyDMARC is concerned.
  //
  // The organisation is carried on each group, because two
  // organisations can hold a group of the same name and the sync has
  // to know which one to read.
  async function listGroups({ onPage = null } = {}) {
    const organisations = await listOrganisations();
    const groups = [];
    for (const org of organisations) {
      const rows = await paged('GET', '/v1/domain-groups', {
        params: { organizationId: org.id }, onPage,
      });
      for (const group of rows) {
        groups.push({
          id: String(group.id),
          name: group.name ?? null,
          orgId: org.id,
          orgName: org.name,
        });
      }
    }
    return { organisations, groups };
  }

  // Every domain under one organisation, in one paged call, raw.
  //
  // Shaping stays in the domain module. Grouping stays in the service,
  // because which group belongs to which client is a stored decision
  // and not something a connector should know.
  async function readOrganisationDomains(orgId, { windowDays = WINDOW_DAYS, onPage = null } = {}) {
    const end = new Date();
    const start = new Date(end.getTime() - windowDays * 86_400_000);
    const window = { start: isoDay(start), end: isoDay(end) };

    const rows = await paged('POST', '/v1/domains/overview', {
      body: {
        organizationId: String(orgId),
        startDate: window.start,
        endDate: window.end,
      },
      onPage,
    });

    return { window, rows };
  }

  return { testConnection, listOrganisations, listGroups, readOrganisationDomains };
}
