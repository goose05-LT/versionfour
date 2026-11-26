// A client's own people, from Halo.
//
// Orchestrates the connector, the pure filter and the store. The preview is
// the point: show what would change, let a person look, then apply.

import { getHaloConnector } from '../connectors/index.js';
import * as contactStore from '../stores/contactStore.js';
import * as clientStore from '../stores/clientStore.js';
import * as siteStore from '../stores/siteStore.js';
import * as settingsStore from '../stores/settingsStore.js';
import {
  DEFAULT_FILTER,
  normaliseFilter,
  normaliseContacts,
  planContactImport,
  describeImport,
} from '../domain/contactImport.js';
import { Actions } from '../audit/auditService.js';

export const SYNC_KIND = 'contact_import';
export const FILTER_KEY = 'contact_import_filter';

// How many example rows of each bucket travel to the browser. The counts
// are exact; the lists are a sample and the screen says so.
const SAMPLE = 100;

export async function getFilter(tenantId) {
  const row = await settingsStore.get(tenantId, FILTER_KEY);
  return {
    filter: normaliseFilter(row?.value ?? DEFAULT_FILTER),
    version: row?.version ?? null,
    // Absent is not empty: never saved and saved-as-the-default are
    // different facts, and the screen shows which.
    isDefault: !row,
  };
}

export async function saveFilter(tenantId, filter, { version = null } = {}) {
  const cleaned = normaliseFilter(filter);
  const row = await settingsStore.put(tenantId, FILTER_KEY, cleaned, { version });
  return { filter: cleaned, version: row.version, isDefault: false };
}

// Everything the plan needs, fetched once.
async function build(tenantId) {
  const connector = await getHaloConnector(tenantId);
  if (!connector) {
    const err = new Error('Halo is not connected. Add the credentials in Settings first.');
    err.status = 400;
    throw err;
  }

  const [{ filter }, clients, existing] = await Promise.all([
    getFilter(tenantId),
    // listForPull, not listForImport: our own company is linked to a
    // Halo client on purpose and its people are ours to document too.
    clientStore.listForPull(tenantId),
    contactStore.listImported(tenantId),
  ]);

  // Only the clients VersionFour manages. Halo holds 29,878 contacts
  // across 1,550 clients and this is the gate that makes that irrelevant.
  const managed = clients.filter((row) => row.haloId != null);
  const clientByHaloId = new Map(managed.map((row) => [Number(row.haloId), row.id]));

  const { byClient, failed } = await connector.listUsersForClients(
    managed.map((row) => Number(row.haloId)),
  );

  // Log what was fetched and how many, never what came back.
  const raw = [...byClient.values()].flat();
  console.log(`[contacts] fetched ${raw.length} contacts across ${byClient.size} clients, ${failed.length} failed`);

  const contacts = normaliseContacts(raw);
  const plan = planContactImport(contacts, existing, filter);

  return { plan, filter, clientByHaloId, failed, clientsSwept: byClient.size };
}

function sample(rows, shape) {
  return rows.slice(0, SAMPLE).map(shape);
}

const shown = (row) => ({
  name: row.name,
  email: row.email ?? null,
  jobTitle: row.jobTitle ?? null,
  keyContact: row.isKeyContact === true,
  changes: row.changes ?? undefined,
});

function present(built) {
  const { plan } = built;
  return {
    counts: plan.counts,
    filter: built.filter,
    clientsSwept: built.clientsSwept,
    // A client whose contacts would not load is reported rather than
    // quietly contributing nothing.
    failed: built.failed,
    create: sample(plan.create, shown),
    update: sample(plan.update, shown),
    missing: sample(plan.missing, shown),
    excluded: plan.excluded,
    nowExcluded: sample(plan.nowExcluded, (r) => ({ name: r.name, email: r.email ?? null, text: r.text })),
    duplicates: plan.duplicates.slice(0, 50),
    duplicateCount: plan.duplicates.length,
    // The lists are capped and the screen says so, because a capped list
    // that looks complete is the same lie as a stale page that looks fresh.
    capped: {
      create: plan.create.length > SAMPLE,
      update: plan.update.length > SAMPLE,
      missing: plan.missing.length > SAMPLE,
    },
    summary: describeImport(plan),
  };
}

export async function preview(auditor, tenantId) {
  const built = await build(tenantId);
  if (auditor) {
    await auditor.audit({
      tenantId,
      action: Actions.CONTACT_IMPORT_PREVIEW,
      outcome: 'ok',
      objectType: 'contact_import',
      detail: { ...built.plan.counts, clientsSwept: built.clientsSwept },
    });
  }
  return present(built);
}

export async function apply(auditor, tenantId) {
  const built = await build(tenantId);

  const sites = await siteStore.listForImport(tenantId);
  const siteByHaloId = new Map(
    sites.filter((row) => row.haloId != null).map((row) => [Number(row.haloId), row.id]),
  );

  const applied = await contactStore.applyImportPlan(tenantId, built.plan, {
    siteByHaloId,
    clientByHaloId: built.clientByHaloId,
  });

  const detail = {
    ...built.plan.counts,
    created: applied.created,
    updated: applied.updated,
    clientsSwept: built.clientsSwept,
    clientsFailed: built.failed.length,
  };

  if (auditor) {
    await auditor.audit({
      tenantId,
      action: Actions.CONTACT_IMPORT_APPLIED,
      outcome: 'ok',
      objectType: 'contact_import',
      detail,
    });
  }

  return { ...present(built), applied, detail };
}
