// What the registrar holds, lined up against what VersionFour documents.
//
// Read only, and a preview rather than an import. Nothing here writes a
// domain, a certificate or a client link. It fetches, joins and reports,
// so that a person can look at the join before anything is created from
// it. The import is a separate decision and a separate screen.
//
// Glyn, 08/12/2026: "Ideally we would map clients, and then SSL
// certificates and domains would auto sync to the client. Unknown domains
// would need to be mapped as synergy I dont think breaks into clients."
//
// He was right. Synergy has no client, no sub-account, no customer: one
// flat reseller account. So "map clients" cannot mean mapping a Synergy
// customer to a VersionFour client, because there is nothing on their side
// to map. It means matching on the domain name, against domain assets that
// already belong to a client here, and asking a person about the rest.
//
// The vendor call is best effort. A Synergy outage must not take a screen
// down; it makes the screen say it could not reach Synergy, which is a
// different thing from Synergy having nothing.

import { getSynergyConnector } from '../connectors/index.js';
import { certificateStage } from '../connectors/synergy/synergyConnector.js';
import { matchRegistrar, domainKey, indexDomainAssets, planAdoption } from '../domain/registrarMatch.js';
import {
  domainIssues, flagDomains, registrarFieldDefinitions, registrarImportedFields,
} from '../domain/registrarFacts.js';
import { describeSnapshot, intervalOf } from '../domain/snapshotAge.js';
import { WEEKLY_SCHEDULE } from '../domain/syncSchedule.js';
import * as assetStore from '../stores/assetStore.js';
import * as connectorSnapshotStore from '../stores/connectorSnapshotStore.js';
import * as assetFieldStore from '../stores/assetFieldStore.js';
import * as assetTypeStore from '../stores/assetTypeStore.js';
import * as clientStore from '../stores/clientStore.js';
import { Actions } from '../audit/auditService.js';

// Which asset types count as a domain. The same two the EasyDMARC join
// uses, deliberately: one idea of what a documented domain is, or a domain
// appears on one screen and not the other and nobody knows which is right.
const DOMAIN_TYPE_KEYS = Object.freeze(['domain', 'website']);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function notFound(message) {
  const err = new Error(message);
  err.status = 404;
  return err;
}

// --- asking the registrar ----------------------------------------------------
//
// Glyn, 08/12/2026: "every time I check on integration hit is reading from
// registrar and takes a long time. Should it not cache and be on a sync
// schedule every week for example?"
//
// So the vendor read is its own function and its answer is kept. What is
// kept is ONLY what Synergy said. The join against what we document is
// redone on every preview and is never stored, because the documented side
// changes the moment somebody writes a domain down: a cached join would be
// wrong within the hour while looking exactly as authoritative as a fresh
// one, which is the failure this whole product exists to avoid.

export const SNAPSHOT = Object.freeze({ kind: 'registrar', provider: 'synergy' });

// Ask Synergy, and keep what they said.
export async function readRegistrar(tenantId) {
  let domains = [];
  let certificates = [];
  let reached = false;
  let error = null;

  try {
    const connector = await getSynergyConnector(tenantId);
    // Sequential rather than in parallel. Synergy publish no rate limit,
    // the client holds a modest one of ours, and a documentation read is
    // never urgent enough to be worth two concurrent runs at somebody
    // else's registrar.
    domains = await connector.listDomains();
    certificates = await connector.listCertificates();
    reached = true;
  } catch (err) {
    error = { message: err.message, detail: err.detail ?? null };
  }

  // Stored either way. A failed attempt does not overwrite the payload,
  // but it does record that we tried and could not, so the screen can
  // say so rather than drawing a week-old answer as this morning's.
  const row = await connectorSnapshotStore.put(tenantId, SNAPSHOT.kind, SNAPSHOT.provider, {
    ok: reached,
    error,
    payload: reached ? { domains, certificates } : null,
  });

  return {
    reached,
    error,
    domains,
    certificates,
    // Null when the read failed and there was nothing stored to fall back
    // on. A fetched-at is the screen's promise that what you are looking
    // at came from somewhere at that moment, so putting one on an empty
    // page would be the one lie this whole arrangement exists to avoid.
    fetchedAt: row?.fetchedAt ? new Date(row.fetchedAt).toISOString() : null,
    snapshot: row,
  };
}

// What Synergy said, from the snapshot unless there is none or the caller
// asked for a fresh one.
async function registrarAnswer(tenantId, { refresh = false } = {}) {
  if (!refresh) {
    const row = await connectorSnapshotStore.get(tenantId, SNAPSHOT.kind, SNAPSHOT.provider);
    // A snapshot that exists but holds no good answer is not an answer.
    // Falling through to a live read is right the first time and wrong
    // forever after, so it only happens when there is nothing stored.
    if (row && row.fetchedAt) {
      return {
        reached: Boolean(row.ok) || Array.isArray(row.payload?.domains),
        error: row.error ?? null,
        domains: row.payload?.domains ?? [],
        certificates: row.payload?.certificates ?? [],
        fetchedAt: new Date(row.fetchedAt).toISOString(),
        snapshot: row,
        fromSnapshot: true,
      };
    }
  }
  return { ...(await readRegistrar(tenantId)), fromSnapshot: false };
}

export async function preview(req, tenantId, { access = null, refresh = false } = {}) {
  // Ours first, so that a Synergy failure still leaves something true to
  // say: how many domains we document, and that we could not reach them.
  const assets = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);

  const answer = await registrarAnswer(tenantId, { refresh });
  const {
    domains, certificates, reached, error, fetchedAt,
  } = answer;

  // A reissued certificate still reads as issued, so counting them all
  // would put three certificates on one host. The connector owns what
  // each stage means; this only asks, and reports the tally rather than
  // one number, because "90 of these were replaced" is the explanation
  // for why 105 certificates became 10.
  const stages = { live: [], pending: [], replaced: [], expired: [], gone: [] };
  for (const cert of certificates) {
    const stage = certificateStage(cert);
    (stages[stage] ?? stages.gone).push(cert);
  }
  const live = stages.live;

  const match = matchRegistrar({
    assets: assets.map((a) => ({
      id: a.id,
      name: a.name,
      clientId: a.clientId,
      clientName: a.clientName,
      status: a.status,
      source: a.source,
    })),
    domains,
    certificates: live,
  });

  // What is wrong with each domain, decided here rather than in the
  // browser. Never trust a computed value from the client, and a rule
  // about whether somebody's registration is about to lapse is not one
  // to have two copies of.
  // Which certificates are already written down against a client, so
  // the screen can offer the rest rather than offering all of them and
  // refusing most. By common name within the client, which is what the
  // asset stands for: a renewal is a new certificate id for the same
  // name and must not make a second record.
  const certificateAssets = await assetStore
    .listByTypeKeys(tenantId, [CERTIFICATE_TYPE_KEY], access);
  const documented = new Set(certificateAssets
    .map((a) => `${a.clientId}:${String(a.name).trim().toLowerCase()}`));
  for (const row of match.certificates) {
    row.documented = Boolean(row.clientId)
      && documented.has(`${row.clientId}:${String(row.commonName ?? '').trim().toLowerCase()}`);
  }

  const today = new Date();
  for (const row of match.domains) {
    row.issues = domainIssues(row, today);
    row.severity = row.issues.some((i) => i.severity === 'bad') ? 'bad'
      : (row.issues.length ? 'warn' : null);
  }
  // Counted here rather than in the browser, so the chip at the top and
  // the rows underneath can never disagree about how many there are.
  const { counts: flagCounts } = flagDomains(match.domains, today);

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_READ,
    outcome: reached ? 'ok' : 'error',
    objectType: 'registrar',
    objectId: 'synergy',
    // What was fetched and how many, never what came back. A Synergy
    // response carries every domain Lindentech hold for anybody.
    detail: {
      reached,
      // Which of the two this was. Auditing a snapshot read as though we
      // had called Synergy would make the log say we asked them 40 times
      // a day when we asked once.
      source: answer.fromSnapshot ? 'snapshot' : 'synergy',
      domains: domains.length,
      certificates: certificates.length,
      matched: match.counts.domainsMatched,
    },
  });

  return {
    provider: 'synergy',
    providerLabel: 'Synergy Wholesale',
    // Absent is not empty. "We could not reach Synergy" and "Synergy hold
    // no domains" are opposite facts and must never render the same.
    reached,
    error,
    fetchedAt,
    // Not synced is not up to date. The screen draws this, so a cached
    // answer can never pass itself off as a live one.
    fromSnapshot: answer.fromSnapshot,
    age: describeSnapshot(answer.snapshot, { everyMs: intervalOf(WEEKLY_SCHEDULE) }),
    // Not one number. "105 certificates, 90 of them already replaced"
    // is the explanation for why the screen shows ten, and without it
    // the screen looks like it lost ninety.
    certificateStages: {
      live: stages.live.length,
      pending: stages.pending.length,
      replaced: stages.replaced.length,
      expired: stages.expired.length,
      gone: stages.gone.length,
      all: certificates.length,
    },
    // Ordered and not issued. Somebody is waiting on these, so they
    // are carried rather than counted and dropped.
    pendingCertificates: stages.pending.map((c) => ({
      externalId: c.externalId, commonName: c.commonName, status: c.status,
      orderedOn: c.orderedOn,
    })),
    domainTypeKeys: [...DOMAIN_TYPE_KEYS],
    // What is wrong, and how much of it. Auto renew off is the finding
    // worth having: on the live account 8 of 233 detailed domains have
    // it off, and nobody was looking.
    flagCounts,
    // What the registrar's facts become on a client's record, so the
    // screen can say what writing one down actually records.
    writesFields: registrarFieldDefinitions().map((f) => f.label),
    writesCertificateFields: registrarFieldDefinitions(CERTIFICATE_TYPE_KEY).map((f) => f.label),
    certificatesDocumented: match.certificates.filter((c) => c.documented).length,
    ...match,
  };
}

// --- writing a domain down ---------------------------------------------------
//
// Glyn, 08/12/2026: "a domain should be mapped to a client. Now, if a
// domain is not in synergy we can still add manually. If that domain
// exists against a client I imagine it would suggest any ssl with that
// domain to automatically map to the client, make sense?"
//
// It does, and it is already how the join works, because the join runs
// against domain assets and does not care where an asset came from. So
// this writes nothing about certificates at all. It writes one domain
// asset against one client, and the certificate follows on the next read
// because its subject lands on that domain. There is no mapping table and
// there should never be one: a second place that says whose a domain is
// is a second place that can disagree with the first.
//
// Three guards, two of them taken from the EasyDMARC adopt path because
// they were right there.
//
//   the name is never taken from the request. It is looked up in what
//   Synergy actually returned, so nobody can post a string and have an
//   asset made from it, and so the asset is named what Synergy calls it
//
//   a domain already documented is refused, not duplicated. Two assets
//   for one name across two clients is the tie that makes the matcher
//   refuse to say whose a certificate is, so creating one here would
//   break the very thing this exists to feed
//
//   the client has to be one the person may see, and a client they may
//   not see returns the same 404 as one that does not exist

export async function adoptDomains(req, tenantId, { clientId, names = [], access = null } = {}) {
  const wanted = [...new Set(names.map((n) => domainKey(n)).filter(Boolean))];
  if (!clientId) throw badRequest('A client is needed.');
  if (wanted.length === 0) throw badRequest('No domain names were given.');

  const client = await clientStore.findById(tenantId, clientId);
  if (!client) throw notFound('No such client.');

  const type = await assetTypeStore.findTypeByKey(tenantId, 'domain');
  if (!type) {
    throw badRequest('There is no Domain asset type. Admin, Assets is where types are added.');
  }

  // Fetched rather than trusted. This is the same read the preview makes,
  // and it is made again here on purpose: the browser may have been
  // looking at a list from an hour ago, and a domain that has left the
  // account since is not one to write down as held.
  const connector = await getSynergyConnector(tenantId);
  const held = await connector.listDomains();
  const heldByKey = new Map();
  for (const row of held) {
    const key = domainKey(row.name);
    if (key && !heldByKey.has(key)) heldByKey.set(key, row);
  }

  const existing = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);
  const { byKey } = indexDomainAssets(existing.map((a) => ({
    id: a.id, name: a.name, clientId: a.clientId, clientName: a.clientName,
  })));

  // The decision is made in one pure place, then carried out here.
  const { toCreate, skipped } = planAdoption({ wanted, heldByKey, byKey });

  // The fields have to exist before there is anywhere to put the facts.
  const addedFields = toCreate.length > 0
    ? await ensureRegistrarFields(tenantId, type.id)
    : [];

  const fetchedAt = new Date().toISOString();
  const created = [];
  for (const { key, name } of toCreate) {
    const asset = await assetStore.createFromSource(tenantId, {
      clientId,
      name,
      assetTypeId: type.id,
      source: 'synergy',
      sourceTypeName: 'Domain',
    });

    // Until 08/12/2026 this wrote the name and stopped, so a domain on a
    // client's page was a bare word while its expiry and renewal setting
    // sat on an administrator's screen nobody else opens. The facts go
    // on the record, into the imported column, where hand written still
    // beats them and a conflict is shown rather than resolved.
    const written = await writeRegistrarFacts(tenantId, asset.id, heldByKey.get(key), fetchedAt);
    created.push({ key, assetId: asset.id, name: asset.name, fields: written });

    await req.audit({
      tenantId,
      action: Actions.ASSET_CREATED,
      outcome: 'ok',
      objectType: 'asset',
      objectId: asset.id,
      clientId,
      // What was written and how many, never the registrar's payload.
      detail: { source: 'synergy', name, fields: written },
    });
  }
  return {
    clientId,
    clientName: client.name,
    created,
    skipped,
    addedFields,
    counts: { created: created.length, skipped: skipped.length },
  };
}

// --- the registrar's facts on the record -------------------------------------

// The Domain type needs somewhere to put an expiry date before one can be
// written. Created once, with fixed keys, and never touched again: a key
// is what a value is stored under, so a second run must find the field it
// made the first time rather than make expires_on_2.
//
// A field somebody has already made under one of these keys is used as it
// stands, label, type and all. Theirs is the one on screen; ours is a
// default for a type that has none, not a thing that overwrites a
// decision a person made.
async function ensureRegistrarFields(tenantId, assetTypeId, kind = 'domain') {
  const existing = await assetFieldStore.listForType(tenantId, assetTypeId);
  const taken = new Set(existing.map((f) => f.key));
  const added = [];
  for (const definition of registrarFieldDefinitions(kind)) {
    if (taken.has(definition.key)) continue;
    await assetFieldStore.create(tenantId, assetTypeId, {
      ...definition,
      position: existing.length + added.length + 1,
    });
    added.push(definition.label);
  }
  return added;
}

async function writeRegistrarFacts(tenantId, assetId, row, fetchedAt, kind = 'domain') {
  // Absent is not empty. A domain the registrar listed without detail
  // gets no facts written rather than a row of blanks, and the empty
  // write still happens so last_synced_at is honest about when we asked.
  const fields = registrarImportedFields(row ?? {}, { fetchedAt, kind });
  await assetStore.replaceImportedFieldsFromSource(tenantId, assetId, 'synergy', fields);
  return Object.keys(fields).length;
}

// --- writing a certificate down ----------------------------------------------
//
// Glyn, 08/12/2026: "Now what about SSL documentation on the client?"
//
// Same shape as a domain and one difference that matters: nobody picks
// the client. A certificate reaches a client through its domain and
// through nothing else, so the client is read from the match rather than
// taken from the request, and a certificate whose domain nobody has
// documented cannot be written down at all. Write the domain down first
// and this finds its client on its own.
//
// That is the whole reason the Domains tab exists before this one.

const CERTIFICATE_TYPE_KEY = 'ssl_certificate';

export async function adoptCertificates(req, tenantId, { names = [], access = null } = {}) {
  const wanted = new Set(names.map((n) => String(n ?? '').trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) throw badRequest('No certificates were given.');

  const type = await assetTypeStore.findTypeByKey(tenantId, CERTIFICATE_TYPE_KEY);
  if (!type) {
    throw badRequest('There is no SSL Certificate asset type. Admin, Assets is where types are added.');
  }

  // Fetched rather than trusted, and matched again here, because which
  // client a certificate belongs to is the highest consequence answer on
  // this screen and must never be a value the browser posted.
  const connector = await getSynergyConnector(tenantId);
  const domains = await connector.listDomains();
  const certificates = await connector.listCertificates();
  const assets = await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access);

  const live = certificates.filter((c) => certificateStage(c) === 'live');
  const match = matchRegistrar({
    assets: assets.map((a) => ({
      id: a.id, name: a.name, clientId: a.clientId, clientName: a.clientName,
    })),
    domains,
    certificates: live,
  });

  // What is already written down, so a certificate is never documented
  // twice. By common name within the client: a renewal is a new
  // certificate id for the same name, and the asset stands for "the
  // certificate for *.bourkes.com.au" rather than for one purchase.
  const existing = await assetStore.listByTypeKeys(tenantId, [CERTIFICATE_TYPE_KEY], access);
  const held = new Set(existing.map((a) => `${a.clientId}:${String(a.name).trim().toLowerCase()}`));

  const fetchedAt = new Date().toISOString();
  const created = [];
  const skipped = [];
  let fieldsReady = false;

  for (const row of match.certificates) {
    const name = String(row.commonName ?? '').trim();
    const key = name.toLowerCase();
    if (!wanted.has(key)) continue;

    if (!row.clientId) {
      skipped.push({
        key: name,
        why: row.tie
          ? 'Two clients document that domain, so whose certificate this is cannot be said.'
          : 'Nobody has documented the domain this certificate is for. Write the domain down first.',
      });
      continue;
    }
    // A client this person may not see is not one they may write to,
    // and the refusal says nothing about whether it exists.
    if (!(await clientStore.findById(tenantId, row.clientId))) {
      skipped.push({ key: name, why: 'That client could not be found.' });
      continue;
    }
    if (held.has(`${row.clientId}:${key}`)) {
      skipped.push({ key: name, why: `Already documented against ${row.clientName}.` });
      continue;
    }

    if (!fieldsReady) {
      await ensureRegistrarFields(tenantId, type.id, CERTIFICATE_TYPE_KEY);
      fieldsReady = true;
    }

    const asset = await assetStore.createFromSource(tenantId, {
      clientId: row.clientId,
      name,
      assetTypeId: type.id,
      source: 'synergy',
      sourceTypeName: 'SSL Certificate',
    });
    const fields = registrarImportedFields(row, { fetchedAt, kind: CERTIFICATE_TYPE_KEY });
    await assetStore.replaceImportedFieldsFromSource(tenantId, asset.id, 'synergy', fields);
    held.add(`${row.clientId}:${key}`);

    created.push({
      key: name,
      assetId: asset.id,
      name: asset.name,
      clientId: row.clientId,
      clientName: row.clientName,
      // How it got there, carried back so the screen can say it. A
      // certificate found through a parent domain is a fact a person
      // should be able to check rather than take on trust.
      viaDomain: row.matchedDomainKey,
      fields: Object.keys(fields).length,
    });

    await req.audit({
      tenantId,
      action: Actions.ASSET_CREATED,
      outcome: 'ok',
      objectType: 'asset',
      objectId: asset.id,
      clientId: row.clientId,
      detail: { source: 'synergy', name, viaDomain: row.matchedDomainKey },
    });
  }

  // Asked for and not found at all. Named rather than silently absent,
  // because a certificate that has been replaced since the screen was
  // drawn is exactly the one somebody needs told about.
  const touched = new Set([...created, ...skipped].map((r) => r.key.toLowerCase()));
  for (const key of wanted) {
    if (!touched.has(key)) {
      skipped.push({ key, why: 'The registrar no longer holds a live certificate by that name.' });
    }
  }

  return {
    created,
    skipped,
    counts: { created: created.length, skipped: skipped.length },
  };
}

// Reading the registrar again for domains already written down.
//
// Not synced is not up to date. An expiry date written in December and
// never read again is a page that looks current and is not, which is the
// failure this product exists to avoid, so the facts have a way to be
// refreshed that does not involve adopting anything.
//
// Read only at the registrar, as every connector here is. Nothing is
// created, nothing is archived, and a domain that has left the Synergy
// account is reported rather than deleted: an asset vanishing because a
// vendor stopped mentioning it is how documentation loses things.
export async function refreshDomains(req, tenantId, { access = null } = {}) {
  const domainAssets = (await assetStore.listByTypeKeys(tenantId, DOMAIN_TYPE_KEYS, access))
    .filter((a) => a.status !== 'archived');
  const certificateAssets = (await assetStore
    .listByTypeKeys(tenantId, [CERTIFICATE_TYPE_KEY], access))
    .filter((a) => a.status !== 'archived');

  // A live read, and it refreshes the snapshot on the way through. A
  // refresh already pays the ten seconds, so letting the screen go on
  // showing a week-old answer afterwards would be the cache lying about
  // work we had just done.
  const answer = await readRegistrar(tenantId);
  if (!answer.reached) {
    const err = new Error(answer.error?.message ?? 'Synergy Wholesale could not be reached.');
    err.status = 502;
    throw err;
  }
  const held = answer.domains;
  const heldByKey = new Map();
  for (const row of held) {
    const key = domainKey(row.name);
    if (key && !heldByKey.has(key)) heldByKey.set(key, row);
  }

  // A certificate is kept current by common name, because that is what
  // the asset stands for. A renewal is a new certificate id for the same
  // name, and the record following the name rather than the purchase is
  // what makes the new expiry land on the page somebody reads.
  const certificates = answer.certificates;
  const liveByName = new Map();
  for (const row of certificates) {
    if (certificateStage(row) !== 'live') continue;
    const key = String(row.commonName ?? '').trim().toLowerCase();
    if (key && !liveByName.has(key)) liveByName.set(key, row);
  }

  const fetchedAt = new Date().toISOString();
  const updated = [];
  const notHeld = [];
  const typesReady = new Set();

  const ready = async (assetTypeId, kind) => {
    if (!assetTypeId || typesReady.has(assetTypeId)) return;
    await ensureRegistrarFields(tenantId, assetTypeId, kind);
    typesReady.add(assetTypeId);
  };

  for (const asset of domainAssets) {
    const key = domainKey(asset.name);
    const row = key ? heldByKey.get(key) : null;
    if (!row) {
      // Named, not silently skipped and not deleted. A domain we
      // document that the registrar does not hold is either somebody
      // else's registration or one that has lapsed, and both are worth
      // a person knowing.
      notHeld.push({
        assetId: asset.id, name: asset.name, clientName: asset.clientName, kind: 'domain',
      });
      continue;
    }
    await ready(asset.assetTypeId, 'domain');
    const written = await writeRegistrarFacts(tenantId, asset.id, row, fetchedAt, 'domain');
    updated.push({ assetId: asset.id, name: asset.name, fields: written, kind: 'domain' });
  }

  for (const asset of certificateAssets) {
    const row = liveByName.get(String(asset.name).trim().toLowerCase());
    if (!row) {
      // A certificate with no live one behind it any more. Not deleted:
      // it is documentation of something that was installed somewhere,
      // and where it is installed is still true even once it lapses.
      notHeld.push({
        assetId: asset.id, name: asset.name, clientName: asset.clientName, kind: 'certificate',
      });
      continue;
    }
    await ready(asset.assetTypeId, CERTIFICATE_TYPE_KEY);
    const written = await writeRegistrarFacts(
      tenantId, asset.id, row, fetchedAt, CERTIFICATE_TYPE_KEY,
    );
    updated.push({ assetId: asset.id, name: asset.name, fields: written, kind: 'certificate' });
  }

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_READ,
    outcome: 'ok',
    objectType: 'registrar',
    objectId: 'synergy',
    detail: {
      refreshed: updated.length,
      notHeld: notHeld.length,
      domains: held.length,
      certificates: certificates.length,
    },
  });

  return {
    fetchedAt,
    updated,
    notHeld,
    counts: {
      documented: domainAssets.length + certificateAssets.length,
      refreshed: updated.length,
      notHeld: notHeld.length,
    },
  };
}
