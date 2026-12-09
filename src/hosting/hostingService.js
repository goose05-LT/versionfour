// Hosting: what Lindentech's own cPanel & WHM server holds, joined to
// what we document.
//
// Glyn, 09/12/2026, asked for a VentraIP integration. VentraIP sell the
// VPS and have no API; the software on it does. See whmClient.js for the
// whole of that story. What matters here is the consequence: this reads a
// server rather than a vendor account, and the server's hostname is what
// gets named on screen.
//
// The same arrangement as the registrar, for the same reasons:
//
// - the vendor read is its own function and its answer is kept, because
//   opening a screen should not mean waiting on somebody else's server;
// - the join against what we document is redone every time and never
//   stored, because the documented side changes the moment somebody
//   writes a domain down, and a cached join would be wrong within the
//   hour while looking exactly as authoritative as a fresh one.
//
// And one rule this file exists to hold: nothing here writes a registrar
// field or an email posture field. Synergy owns the registration,
// EasyDMARC owns SPF, DKIM and DMARC, and this owns where the site
// actually sits. They meet on one domain record and overwrite nothing of
// each other's, because replaceImportedFieldsFromSource replaces one
// source's entries only.

import { getWhmConnector } from '../connectors/index.js';
import { summariseZone, matchHosting, hostingFieldDefinitions, hostingImportedFields } from '../domain/hostingFacts.js';
import { domainKey } from '../domain/registrarMatch.js';
import { describeSnapshot, intervalOf } from '../domain/snapshotAge.js';
import { WEEKLY_SCHEDULE } from '../domain/syncSchedule.js';
import * as assetStore from '../stores/assetStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import * as connectorSnapshotStore from '../stores/connectorSnapshotStore.js';
import { Actions } from '../audit/auditService.js';

// The same two types the registrar and the EasyDMARC join use. One idea
// of what a documented domain is, or a domain appears on one screen and
// not the other and nobody knows which is right.
const DOMAIN_TYPE_KEYS = Object.freeze(['domain', 'website']);

// A ceiling on how many zone files one read will parse. Not a paging
// limit: it is a guard against a server with ten thousand zones on it
// turning a documentation read into an afternoon.
const MAX_ZONES = 400;

export const SNAPSHOT = Object.freeze({ kind: 'hosting', provider: 'whm' });

// Ask the server, and keep what it said.
export async function readHosting(tenantId, { withZones = true } = {}) {
  let accounts = [];
  let zones = [];
  let zoneRecords = {};
  let zonesFailed = [];
  let host = null;
  let reached = false;
  let error = null;

  try {
    const connector = await getWhmConnector(tenantId);
    host = connector.host;
    accounts = await connector.listAccounts();
    zones = await connector.listZones();

    if (withZones && zones.length > 0) {
      const wanted = zones.slice(0, MAX_ZONES);
      const result = await connector.readZones(wanted);
      for (const { domain, records } of result.zones) zoneRecords[domain] = records;
      zonesFailed = result.failed;
    }
    reached = true;
  } catch (err) {
    error = { message: err.message, detail: err.detail ?? null };
    // A read that got the accounts and then fell over on the zones has
    // still told us something true. Keeping it is better than throwing
    // the accounts away to be tidy about the failure.
    if (accounts.length === 0) {
      accounts = [];
      zones = [];
      zoneRecords = {};
    }
  }

  const gotSomething = reached || accounts.length > 0;

  // Stored either way. A failed attempt does not overwrite the payload,
  // but it does record that we tried and could not, so the screen can
  // say so rather than drawing a week-old answer as this morning's.
  const row = await connectorSnapshotStore.put(tenantId, SNAPSHOT.kind, SNAPSHOT.provider, {
    ok: gotSomething,
    error,
    payload: gotSomething ? {
      host, accounts, zones, zoneRecords, zonesFailed, zonesCapped: zones.length > MAX_ZONES,
    } : null,
  });

  return {
    reached,
    error,
    host,
    accounts,
    zones,
    zoneRecords,
    zonesFailed,
    // Null when the read failed and there was nothing stored to fall
    // back on. A fetched-at is the screen's promise that what you are
    // looking at came from somewhere at that moment.
    fetchedAt: row?.fetchedAt ? new Date(row.fetchedAt).toISOString() : null,
    snapshot: row,
  };
}

// What the server said, from the snapshot unless there is none or the
// caller asked for a fresh one.
async function hostingAnswer(tenantId, { refresh = false } = {}) {
  if (!refresh) {
    const row = await connectorSnapshotStore.get(tenantId, SNAPSHOT.kind, SNAPSHOT.provider);
    // A snapshot that exists but holds no good answer is not an answer.
    // Falling through to a live read is right the first time and wrong
    // forever after, so it only happens when there is nothing stored.
    if (row && row.fetchedAt) {
      return {
        reached: Boolean(row.ok) || Array.isArray(row.payload?.accounts),
        error: row.error ?? null,
        host: row.payload?.host ?? null,
        accounts: row.payload?.accounts ?? [],
        zones: row.payload?.zones ?? [],
        zoneRecords: row.payload?.zoneRecords ?? {},
        zonesFailed: row.payload?.zonesFailed ?? [],
        zonesCapped: row.payload?.zonesCapped === true,
        fetchedAt: new Date(row.fetchedAt).toISOString(),
        snapshot: row,
        fromSnapshot: true,
      };
    }
  }
  return { ...(await readHosting(tenantId)), fromSnapshot: false };
}

export async function preview(req, tenantId, { access = null, refresh = false } = {}) {
  // Ours first, so that a server failure still leaves something true to
  // say: how many domains we document, and that we could not reach it.
  const assets = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);

  const answer = await hostingAnswer(tenantId, { refresh });
  const {
    host, accounts, zones, zoneRecords, zonesFailed, reached, error, fetchedAt,
  } = answer;

  const match = matchHosting({
    assets: assets.map((a) => ({
      id: a.id,
      name: a.name,
      clientId: a.clientId,
      clientName: a.clientName,
      status: a.status,
      source: a.source,
    })),
    accounts,
    zones,
    host,
  });

  // The zone summary per account, so the screen can show where a site
  // points without shipping every record in the file to the browser.
  for (const row of match.accounts) {
    const records = row.key ? zoneRecords[row.key] : null;
    row.zone = records ? summariseZone(row.key, records) : null;
  }
  for (const row of match.zonesWithoutAccount) {
    const records = zoneRecords[row.key] ?? null;
    row.zone = records ? summariseZone(row.key, records) : null;
  }

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_READ,
    outcome: reached ? 'ok' : 'failed',
    objectType: 'hosting',
    objectId: 'whm',
    // What was fetched and how many, never what came back.
    detail: {
      host,
      accounts: accounts.length,
      zones: zones.length,
      fromSnapshot: answer.fromSnapshot === true,
      ...(error ? { error: error.message } : {}),
    },
  });

  return {
    provider: 'whm',
    providerLabel: 'cPanel & WHM',
    host,
    reached,
    error,
    fetchedAt,
    // How old what you are looking at is, said on the page rather than
    // tucked in a tooltip. A cached screen looks exactly like a live one
    // unless it says otherwise.
    age: describeSnapshot(answer.snapshot, { everyMs: intervalOf(WEEKLY_SCHEDULE) }),
    fromSnapshot: answer.fromSnapshot === true,
    zonesFailed,
    zonesCapped: answer.zonesCapped === true,
    // What this connector is allowed to write, said out loud on the
    // screen rather than only in a comment. A person about to press
    // Refresh should be able to see that it cannot touch the expiry.
    writesFields: hostingFieldDefinitions().map((f) => ({
      key: f.key, label: f.label, section: f.section,
    })),
    documented: assets.length,
    ...match,
  };
}

// --- writing the facts onto the domain records -------------------------------

async function ensureHostingFields(tenantId, assetTypeId) {
  const existing = await assetFieldStore.listForType(tenantId, assetTypeId);
  const taken = new Set(existing.map((f) => f.key));
  const added = [];
  for (const definition of hostingFieldDefinitions()) {
    if (taken.has(definition.key)) continue;
    await assetFieldStore.create(tenantId, assetTypeId, {
      ...definition,
      position: existing.length + added.length + 1,
    });
    added.push(definition.label);
  }
  return added;
}

// Put what the server knows onto the domains somebody has documented.
//
// A live read, and it refreshes the snapshot on the way through: a
// refresh already pays the wait, so letting the screen go on showing a
// week-old answer afterwards would be the cache lying about work we had
// just done.
export async function refreshDomains(req, tenantId, { access = null } = {}) {
  const domainAssets = (await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access))
    .filter((a) => a.status !== 'archived');

  const answer = await readHosting(tenantId);
  if (!answer.reached) {
    const err = new Error(answer.error?.message ?? 'The hosting server could not be reached.');
    err.status = 502;
    throw err;
  }

  const accountByKey = new Map();
  for (const account of answer.accounts) {
    const key = domainKey(account.domain);
    if (key && !accountByKey.has(key)) accountByKey.set(key, account);
  }
  const zoneKeys = new Set(answer.zones.map((z) => domainKey(z)).filter(Boolean));

  const fetchedAt = new Date().toISOString();
  const updated = [];
  const notHere = [];
  const typesReady = new Set();

  for (const asset of domainAssets) {
    const key = domainKey(asset.name);
    const account = key ? (accountByKey.get(key) ?? null) : null;
    const records = key ? (answer.zoneRecords[key] ?? null) : null;
    const zone = zoneKeys.has(key) && records ? summariseZone(key, records) : null;

    if (!account && !zone) {
      // Named, not silently skipped. A domain we document that this
      // server has never heard of is the normal case: the site is at
      // Cloudflare, or AWS, or somewhere nobody has written down. That
      // is a true and useful thing for the screen to be able to say,
      // and it is not an error.
      notHere.push({ assetId: asset.id, name: asset.name, clientName: asset.clientName });
      continue;
    }

    if (asset.assetTypeId && !typesReady.has(asset.assetTypeId)) {
      await ensureHostingFields(tenantId, asset.assetTypeId);
      typesReady.add(asset.assetTypeId);
    }

    const fields = hostingImportedFields({ host: answer.host, account, zone }, { fetchedAt });
    await assetStore.replaceImportedFieldsFromSource(tenantId, asset.id, 'whm', fields);
    updated.push({
      assetId: asset.id,
      name: asset.name,
      clientName: asset.clientName,
      fields: Object.keys(fields).length,
      hosted: Boolean(account),
      zoneHere: Boolean(zone),
    });
  }

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_READ,
    outcome: 'ok',
    objectType: 'hosting',
    objectId: 'whm',
    detail: {
      host: answer.host,
      refreshed: updated.length,
      notHere: notHere.length,
      accounts: answer.accounts.length,
      zones: answer.zones.length,
    },
  });

  return {
    fetchedAt,
    host: answer.host,
    updated,
    notHere,
    counts: {
      documented: domainAssets.length,
      refreshed: updated.length,
      notHere: notHere.length,
    },
  };
}
