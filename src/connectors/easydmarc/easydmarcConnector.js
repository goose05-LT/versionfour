// The EasyDMARC connector. testConnection plus the two reads the
// Security section needs.
//
// Read only, enforced by the allow list in easydmarcClient.js rather
// than by the verb, because EasyDMARC uses POST for reads.

import { createEasyDmarcClient, EasyDmarcError } from './easydmarcClient.js';
import { readingFrom, totalFrom } from '../../domain/domainAuthentication.js';

// The maximum the shared pageSize parameter allows. Worth stating:
// pageSize defaults to 20 in the getting started guide and to 1 in the
// OpenAPI document for /v1/domains/overview, so it is always sent.
const PAGE_SIZE = 100;
// A partner with more than 5,000 organisations is not Lindentech, and
// a paging bug that loops forever is worse than one that stops.
const MAX_PAGES = 50;

// How far back the compliance figures look. Thirty days is what the
// EasyDMARC dashboard shows by default, and the window is stored with
// the reading so the percentage can be read honestly.
const WINDOW_DAYS = 30;

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

export function createEasyDmarcConnector(config) {
  const client = createEasyDmarcClient(config);

  async function testConnection() {
    try {
      // The cheapest call that both proves the credential and names
      // what it belongs to. It also reports whether the partner is a
      // RESELLER or a STANDARD one, which is worth seeing on the
      // Integrations card.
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

  // Every organisation in the partner tenant. An organisation is a
  // client.
  async function listOrganisations({ onPage = null } = {}) {
    const rows = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const payload = await client.get('/v1/organizations', { page, limit: PAGE_SIZE, pageSize: PAGE_SIZE });
      // The two published envelopes again.
      const batch = Array.isArray(payload?.data) ? payload.data
        : (Array.isArray(payload?.items) ? payload.items : []);
      rows.push(...batch);

      // What was fetched and how many, never what came back.
      if (onPage) onPage({ page, received: batch.length, soFar: rows.length });

      const total = totalFrom(payload);
      if (batch.length < PAGE_SIZE) break;
      if (total !== null && rows.length >= total) break;
    }

    return rows.map((org) => ({
      id: String(org.id),
      name: org.name ?? null,
    }));
  }

  // One organisation's domains, with the policy and the compliance
  // figures. The only call that answers the Security row.
  async function readDomains(orgId, { windowDays = WINDOW_DAYS } = {}) {
    const end = new Date();
    const start = new Date(end.getTime() - windowDays * 86_400_000);
    const window = { start: isoDay(start), end: isoDay(end) };

    const rows = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const payload = await client.post('/v1/domains/overview', {
        organizationId: String(orgId),
        startDate: window.start,
        endDate: window.end,
        page,
        // Always sent. The OpenAPI document says this defaults to 1,
        // which would read one domain per page and look like a client
        // with a single domain.
        pageSize: PAGE_SIZE,
      });

      const batch = Array.isArray(payload?.data) ? payload.data
        : (Array.isArray(payload?.items) ? payload.items : []);
      rows.push(...batch);

      const total = totalFrom(payload);
      if (batch.length < PAGE_SIZE) break;
      if (total !== null && rows.length >= total) break;
    }

    return readingFrom({ data: rows }, { window });
  }

  return { testConnection, listOrganisations, readDomains };
}
