// The Huntress connector. testConnection plus the two reads the Security
// section needs.
//
// Read only, and not by convention: the client it is built on exposes
// `get` and `getAll` and has no code path that could send anything else.
//
// Probed 25/11/2026, see docs/HUNTRESS.md.

import { createHuntressClient, HuntressError } from './huntressClient.js';
import { summaryFrom, usageFrom } from '../../domain/huntressCoverage.js';

export function createHuntressConnector(config) {
  const client = createHuntressClient(config);

  async function testConnection() {
    try {
      // The cheapest call that proves the credential, and the only one
      // that names what it is connected to. One request.
      const payload = await client.get('/v1/account');
      const account = payload?.account ?? null;
      if (!account) {
        return { ok: true, detail: 'connected, account not reported' };
      }
      const name = account.name ?? account.subdomain ?? 'an account';
      const status = account.status ? `, ${account.status}` : '';
      return { ok: true, detail: `connected to ${name}${status}` };
    } catch (err) {
      if (err instanceof HuntressError) {
        return { ok: false, error: err.message, detail: err.detail };
      }
      return { ok: false, error: 'Huntress connection failed', detail: err.message };
    }
  }

  // Every organisation, with the counts the list call carries for free.
  // One or two requests for the whole account.
  async function listOrganisations({ onPage = null } = {}) {
    const rows = await client.getAll('/v1/organizations', 'organizations', {}, { onPage });
    return rows.map((org) => ({
      id: String(org.id),
      name: org.name ?? null,
      key: org.key ?? null,
      summary: summaryFrom(org),
    }));
  }

  // One organisation, with actual_usages: the only call that says which
  // products are active and how many agents have stopped calling home.
  // One request each, against a limit of 60 a minute.
  async function readOrganisation(orgId) {
    const payload = await client.get(`/v1/organizations/${encodeURIComponent(orgId)}`);
    const org = payload?.organization ?? null;
    if (!org) {
      throw new HuntressError(`Huntress returned no organisation for ${orgId}`, { status: 404 });
    }
    return {
      id: String(org.id),
      name: org.name ?? null,
      summary: summaryFrom(org),
      // null when the payload carried no actual_usages, which is a
      // different thing from an organisation running nothing.
      usage: usageFrom(org),
    };
  }


  // Every machine in the account, in one paged sweep.
  //
  // organization_id is an OPTIONAL filter on this endpoint, so asking
  // without it returns the lot and the service splits them by
  // organisation afterwards. A handful of calls for the whole estate
  // rather than one per client, which at 60 requests a minute is the
  // difference between seconds and minutes.
  async function listAgents({ onPage = null } = {}) {
    return client.getAll('/v1/agents', 'agents', {}, { onPage, maxPages: 60 });
  }

  return { testConnection, listOrganisations, readOrganisation, listAgents };
}
