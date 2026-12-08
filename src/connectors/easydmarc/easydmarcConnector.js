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
// pageSize defaults to 20 in the getting started guide and their spec
// caps it at 100.
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

// The two published envelopes, since the spec and the guide disagree.
function rowsOf(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

export function createEasyDmarcConnector(config) {
  const client = createEasyDmarcClient(config);

  // Does the credential work, and for what.
  //
  // It used to ask /v1/partners/me and stop. On 08/12/2026 that endpoint
  // started returning 401 while the credential itself was fine, and the
  // screen said "EasyDMARC returned 401 for /v1/partners/me" and nothing
  // else. That is a dead end: it does not say whether the token minted,
  // whether anything else can be read, or what a person should go and
  // change. Meanwhile the nightly sync was failing for its own reasons
  // and nobody connected the two.
  //
  // So it tries the endpoints in the order they matter and reports what
  // it found. A credential that cannot read the partner record but can
  // read the organisations is a WORKING credential for everything
  // VersionFour does, and saying otherwise sends somebody off to rotate
  // a key that was never the problem.
  // The read every nightly sync lives on.
  //
  // It used to be POST /v1/domains/overview. On 08/12/2026 that call was
  // found to have returned 422 on every run since the day it was built,
  // never once succeeding, with the bare phrase "Unprocessable Entity"
  // and no field named. Ten request shapes were tried against the live
  // credential: the body alone, the organisation in the query string, in
  // both, the query string with an empty body, snake case, camel case,
  // with and without paging, with full timestamps and with epoch
  // seconds. Every one came back 422, while GET /v1/domains for the SAME
  // organisation answered immediately.
  //
  // So the credential is sound, the organisation is real and readable,
  // and the fault is that one endpoint. Guessing further would be
  // guessing, and the sync has been collecting nothing for a fortnight.
  // It now reads the list that answers. What that costs is the volume,
  // the pass rates and the compliance percentage, which come back null
  // and are shown as not known rather than as zero.
  //
  // Asking EasyDMARC what /v1/domains/overview wants is the open
  // question. It is still on the client's allow list, so the day there
  // is an answer this is a small change and not a rewrite.
  async function probeDomains(org) {
    const id = String(org?.id ?? '');
    // Said first, because it is the cheapest possible explanation and
    // the one that would make every other result meaningless: an
    // organisation list whose rows do not carry `id` would have us
    // asking EasyDMARC about an organisation that cannot exist.
    if (id === '' || id === 'undefined' || id === 'null') {
      return {
        ok: false,
        error: 'The organisation list came back without usable ids',
        detail: `the id read as "${id}". Keys on the row: `
          + `${Object.keys(org ?? {}).join(', ') || 'none'}.`,
      };
    }

    try {
      const payload = await client.get('/v1/domains', { organizationId: id, page: 1, pageSize: 1 });
      // How many, never what came back.
      return { ok: true, total: totalFrom(payload) };
    } catch (err) {
      return { ok: false, error: err.message, detail: err.detail ?? null };
    }
  }

  async function testConnection() {
    const asError = (err) => (err instanceof EasyDmarcError
      ? { error: err.message, detail: err.detail }
      : { error: 'EasyDMARC connection failed', detail: err.message });

    // 1. The partner record. Nice to have: it names the account.
    let partner = null;
    let partnerError = null;
    try {
      partner = await client.get('/v1/partners/me');
    } catch (err) {
      partnerError = asError(err);
    }

    // 2. The organisations. This one is not optional: every read the
    // sync makes starts here, so this is what "connected" has to mean.
    let organisations = [];
    try {
      const payload = await client.get('/v1/organizations', { page: 1, pageSize: 1, limit: 1 });
      organisations = rowsOf(payload);
    } catch (err) {
      const failed = asError(err);
      // Both failed. Now it really is the credential, and the token
      // either minted or it did not, which is the thing to say.
      return {
        ok: false,
        error: failed.error,
        detail: client.hasToken()
          ? 'the credential signs in but may read nothing. Check API access and the partner scope in EasyDMARC.'
          : (failed.detail ?? 'the credential could not sign in'),
      };
    }

    // 3. The read the sync actually lives on.
    //
    // This step is the lesson from 08/12/2026. The test button said
    // "connected" for days while every nightly sync read nothing,
    // because it tested /v1/partners/me and the sync does not use it. A
    // test that does not exercise the path the work takes is a test that
    // tells you the wrong thing confidently, which is worse than having
    // no button at all.
    //
    // One organisation, one page, one row.
    let overviewError = null;
    let found = null;
    if (organisations.length > 0) {
      const probe = await probeDomains(organisations[0]);
      if (!probe.ok) overviewError = { error: probe.error, detail: probe.detail };
      else found = probe.total;
    }

    if (overviewError) {
      // The one that matters. Signing in and listing organisations while
      // this fails is exactly the state that looked healthy for days.
      return {
        ok: false,
        error: `The credential signs in, but reading a client's domains fails: ${overviewError.error}`,
        detail: 'This is the read every nightly sync makes, so nothing is being collected. '
          + (overviewError.detail ?? 'Check the API access and scope in EasyDMARC.'),
      };
    }

    const name = partner?.name ?? null;
    const type = partner?.partnerType ? String(partner.partnerType).toLowerCase() : null;
    // How many, not which. A count says the read worked and says nothing
    // about anybody's domains.
    const shape = found === null
      ? ''
      : ` The first organisation reports ${found} ${found === 1 ? 'domain' : 'domains'}.`;

    if (partnerError) {
      // Connected, with a caveat said plainly rather than a green tick
      // that hides it or a red cross that overstates it.
      return {
        ok: true,
        detail: 'connected, and the read the sync needs works. The partner record would not: '
          + `${partnerError.error}. Nothing VersionFour reads needs it, so this is a `
          + `note rather than a fault.${shape}`,
      };
    }

    if (!name) return { ok: true, detail: `connected, partner not reported.${shape}` };
    return { ok: true, detail: `connected to ${name}${type ? `, ${type}` : ''}.${shape}` };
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
  async function readOrganisationDomains(orgId, { onPage = null } = {}) {
    const rows = await paged('GET', '/v1/domains', {
      params: { organizationId: String(orgId) },
      onPage,
    });

    // No window, because this list is not measured over one. The
    // compliance percentage was the only thing the window described, and
    // it is not in this answer. Returning the last thirty days here
    // would put dates under a figure they did not produce, which is the
    // kind of number nobody can check and everybody believes.
    return { window: null, rows };
  }

  return { testConnection, listOrganisations, listGroups, readOrganisationDomains };
}
