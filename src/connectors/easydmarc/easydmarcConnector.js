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
  // The read every nightly sync lives on, tried until one shape works.
  //
  // 08/12/2026: that read has returned 422 on every run since the day it
  // was built. Never once succeeded. EasyDMARC's published spec says our
  // field names and types are right and marks nothing as required, and
  // their 422 body is the bare phrase "Unprocessable Entity" with no
  // field in it, so neither the spec nor the error says what is wrong.
  //
  // Guessing in silence is what produced a connector that never worked,
  // so this guesses out loud instead: a handful of shapes, each one a
  // specific thing that might be wrong, and the screen says which of
  // them EasyDMARC accepts. All reads. Once the answer is known this
  // collapses to the one shape that works.
  //
  // First round, deployed and run: the body alone, the organisation
  // alone, full timestamps and snake case all returned the same 422, and
  // the id came back looking like "org_...", which is exactly the format
  // their own example gives. So the request is not malformed and the id
  // is not junk.
  //
  // What that leaves is WHERE the organisation is named. Every other
  // endpoint in their spec takes organizationId as a REQUIRED QUERY
  // parameter, and their 422 is documented as "the organization with the
  // provided organization_id doesn't exist". A route that reads the
  // organisation from the query string, on a request that only has it in
  // the body, would resolve nothing and say precisely that.
  function overviewShapes(org) {
    const today = isoDay(new Date());
    const weekAgo = isoDay(new Date(Date.now() - 7 * 86_400_000));
    const id = String(org?.id ?? '');
    const dates = { startDate: weekAgo, endDate: today, page: 1, pageSize: 1 };
    return [
      // What the sync sends today, so the report always says plainly
      // whether the real thing works.
      {
        label: 'as the sync sends it',
        body: { organizationId: id, ...dates },
      },
      // The hypothesis above: named where every other endpoint of theirs
      // names it.
      {
        label: 'the organisation in the query string',
        body: dates,
        params: { organizationId: id },
      },
      // Belt and braces, in case the route reads the query string and
      // then validates the body against it.
      {
        label: 'the organisation in both',
        body: { organizationId: id, ...dates },
        params: { organizationId: id },
      },
      // And with nothing else to object to, in case one of the paging or
      // date fields is what it cannot process.
      {
        label: 'the query string alone',
        body: {},
        params: { organizationId: id },
      },
      // Not the read we want, but it settles whether ANY domains route
      // answers for this organisation. If this works and the overview
      // does not, the fault is the one endpoint and not the credential.
      {
        label: 'the plain domain list',
        method: 'GET',
        path: '/v1/domains',
        params: { organizationId: id, page: 1, pageSize: 1 },
      },
    ];
  }

  async function probeOverview(org) {
    const id = String(org?.id ?? '');
    // Said first, because it is the cheapest possible explanation and
    // the one that would make every other result meaningless: an
    // organisation list whose rows do not carry `id` would have us
    // posting the literal string "undefined" every night.
    if (id === '' || id === 'undefined' || id === 'null') {
      return {
        ok: false,
        error: 'The organisation list came back without usable ids',
        detail: `the id read as "${id}", so every read since has asked EasyDMARC about an `
          + `organisation that cannot exist. Keys on the row: ${Object.keys(org ?? {}).join(', ') || 'none'}.`,
      };
    }

    const tried = [];
    for (const shape of overviewShapes(org)) {
      const { label, method = 'POST', path = '/v1/domains/overview' } = shape;
      try {
        if (method === 'GET') await client.get(path, shape.params);
        else await client.post(path, shape.body, shape.params);
        // The plain list is a diagnostic, not the read the sync needs,
        // so it never counts as the overview working.
        if (path !== '/v1/domains/overview') {
          tried.push(`${label}: works, so the credential can read this organisation`);
          continue;
        }
        return { ok: true, worked: label, tried };
      } catch (err) {
        tried.push(`${label}: ${err.message}${err.detail ? ` (${err.detail})` : ''}`);
      }
    }
    return {
      ok: false,
      error: 'EasyDMARC refused every shape of the domains read',
      detail: `${tried.join(' | ')}. The id looks like "${id.slice(0, 4)}...".`,
    };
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
    // One organisation, one page, one row. It writes nothing: the POST
    // is a read, which is why this connector is guarded by an allow list
    // rather than by the verb.
    let overviewError = null;
    let overviewWorked = null;
    if (organisations.length > 0) {
      const probe = await probeOverview(organisations[0]);
      if (!probe.ok) overviewError = { error: probe.error, detail: probe.detail };
      else overviewWorked = probe.worked;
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
    // Named while the probe is still here, so the answer to "which shape
    // does EasyDMARC accept" is on the screen rather than in a log.
    const shape = overviewWorked ? ` Domains read with ${overviewWorked}.` : '';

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
