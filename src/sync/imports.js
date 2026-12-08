// What VersionFour reads from the systems that already know, one entry per
// import rather than one import with a schedule bolted to it.
//
// Until now there was a single schedule called "the sync", and it meant the
// client import. Assets were a button somebody had to remember to press and
// agents were a button that did not exist yet. Three different things read
// on three different rhythms: clients change weekly, assets change daily,
// and the staff list changes when somebody joins.
//
// So an import is a row here with its own schedule, its own run history and
// its own connector. Adding the Ninja one later is a row and a runner.

import * as clientImportService from '../clients/clientImportService.js';
import * as assetService from '../assets/assetService.js';
import * as agentSyncService from '../users/agentSyncService.js';
import * as contactImportService from '../contacts/contactImportService.js';
import * as securityService from '../security/securityService.js';
import * as registrarService from '../registrar/registrarService.js';
import { WEEKLY_SCHEDULE } from '../domain/syncSchedule.js';

// The integrations an import can belong to. The name is what the screen
// calls it; the connector is what has to be configured for it to run.
export const INTEGRATIONS = [
  {
    key: 'halo',
    name: 'HaloPSA',
    category: 'PSA',
    // Halo joins clients too, and it was the only integration here
    // without the tab that says so. Glyn, 26/11/2026: "I dont see
    // mappings." He was on this page, where Huntress and EasyDMARC
    // have a Mapping tab and this one did not, so there was nothing
    // to see. The join is different from theirs, because the import
    // writes most of it and a person only has to deal with what it
    // could not: a client typed in here, and our own company.
    joins: true,
    connector: { kind: 'psa', provider: 'halo' },
    purpose: 'The system of record for who the clients are, what they are on, and who works here.',
  },
  {
    key: 'ninja',
    name: 'NinjaRMM',
    category: 'RMM',
    connector: { kind: 'rmm', provider: 'ninja' },
    purpose: 'Devices, their patch state and what is actually installed on them.',
  },
  {
    key: 'unifi',
    name: 'Unifi',
    category: 'Network',
    connector: { kind: 'network', provider: 'unifi' },
    purpose: 'Networks, wifi and the security settings a controller can report.',
  },
  {
    key: 'huntress',
    name: 'Huntress',
    category: 'Security',
    // Clients are joined to something over there, and that vendor's
    // products are pointed at plan features. Both belong on this
    // integration's own page rather than on a screen of their own,
    // so adding a vendor is always the same two places: credentials
    // in Integrations, everything else in its block here.
    joins: true,
    connector: { kind: 'security', provider: 'huntress' },
    purpose: 'Which security products a client is actually running, as against what their plan says they get.',
  },
  {
    key: 'easydmarc',
    name: 'EasyDMARC',
    category: 'Security',
    joins: true,
    connector: { kind: 'security', provider: 'easydmarc' },
    purpose: 'Whether the domains a client sends from are published at enforcement, so nobody else can send as them.',
  },
  {
    key: 'synergy',
    name: 'Synergy Wholesale',
    category: 'Registrar',
    // No joins tab, and that is the shape of their account rather than
    // something missing. Synergy have no customer, no sub-account and no
    // client: one flat reseller account. A domain reaches a client by its
    // name matching a domain somebody wrote down, which is what the
    // registrar screen is for.
    connector: { kind: 'registrar', provider: 'synergy' },
    purpose: 'When each domain and certificate expires, whether it renews itself, and where the domain is delegated.',
  },
];

// The order the Import screen groups them in. Systems of record
// first, then the things that overlay what they say.
export const CATEGORIES = Object.freeze(['PSA', 'RMM', 'Security', 'Network', 'Registrar']);

export const IMPORTS = [
  {
    key: 'clients',
    integration: 'halo',
    name: 'Clients and sites',
    // `kind` is the value in sync_runs, and `scheduleKey` is the settings
    // row. Both keep the names they have had since migration 006, because
    // renaming them would orphan every run already recorded and the
    // schedule somebody set in production.
    kind: 'client_import',
    scheduleKey: 'client_import_schedule',
    reads: 'Every client Halo has ever billed, filtered down to the ones VersionFour manages, and the sites underneath them.',
    // The client import writes and finishes its own run row, because the
    // preview and apply path has done that since before there was a
    // scheduler. The others are wrapped.
    ownsRunRow: true,
    run: (tenantId, { auditor, runRow }) => clientImportService.apply(auditor, tenantId, { runRow }),
  },
  {
    key: 'assets',
    integration: 'halo',
    name: 'Assets',
    kind: 'asset_import',
    scheduleKey: 'asset_import_schedule',
    reads: 'Every asset against a managed client, mapped onto Lindentech\'s own asset types. An asset whose type nobody has mapped still comes in.',
    ownsRunRow: false,
    run: async (tenantId, { auditor }) => {
      const result = await assetService.apply(auditor, tenantId);
      return {
        created: result.applied?.created ?? 0,
        updated: result.applied?.updated ?? 0,
        missing: result.applied?.notTouched?.missing ?? 0,
      };
    },
  },
  {
    key: 'contacts',
    integration: 'halo',
    // Halo calls them Users and calls Lindentech's own people Agents.
    // Using Halo's words here means the two imports read the way the
    // system they come from reads.
    name: 'Users',
    kind: 'contact_import',
    scheduleKey: 'contact_import_schedule',
    reads: 'The people who work at a managed client, which Halo calls users. Halo holds 29,878 of them across 1,550 clients, so this asks per client rather than sweeping the lot.',
    ownsRunRow: false,
    run: async (tenantId, { auditor }) => {
      const result = await contactImportService.apply(auditor, tenantId);
      return result.detail;
    },
  },
  {
    key: 'agents',
    integration: 'halo',
    name: 'Agents',
    kind: 'agent_import',
    scheduleKey: 'agent_import_schedule',
    reads: 'Lindentech\'s own staff, matched to the accounts that already exist here. It never creates an account.',
    // Writes and finishes its own run row, the same way the client import
    // does, because it records a partial failure that the generic wrapper
    // could not describe.
    ownsRunRow: true,
    run: async (tenantId, { auditor, runRow }) => agentSyncService.apply(tenantId, { auditor, runRow }),
  },
  {
    key: 'huntressCoverage',
    integration: 'huntress',
    name: 'Security coverage',
    kind: 'huntress_coverage',
    scheduleKey: 'huntress_coverage_schedule',
    reads: 'Which Huntress products each joined client is actually running, and how many of their agents have stopped calling home. One cheap call for every organisation, then one call per client against a limit of 60 a minute.',
    ownsRunRow: false,
    run: async (tenantId, { auditor, log }) => securityService.syncCoverage(tenantId, { auditor, log }),
  },
  {
    key: 'huntressAgents',
    integration: 'huntress',
    name: 'Machines',
    kind: 'huntress_agents',
    scheduleKey: 'huntress_agents_schedule',
    reads: 'Every machine Huntress has an agent on, with whether EDR is actually installed and when it last called home. One sweep of the account covers every client, split by organisation afterwards.',
    ownsRunRow: false,
    run: async (tenantId, { auditor, log }) => securityService.syncAgents(tenantId, { auditor, log }),
  },
  {
    key: 'domainAuthentication',
    integration: 'easydmarc',
    name: 'Domain authentication',
    kind: 'easydmarc_domains',
    scheduleKey: 'easydmarc_domains_schedule',
    reads: 'Every domain EasyDMARC watches, with its DMARC policy, whether the client sends from it and how much of their mail is passing, split across the domain groups each client is joined to. One read per EasyDMARC organisation covers every client under it.',
    ownsRunRow: false,
    // A client whose domain group EasyDMARC no longer reports did not
    // get read either, so it counts with the failures. `missing` means
    // something else in the asset import, which is why this is said per
    // import rather than assumed.
    failures: (detail) => (detail?.failed ?? 0) + (detail?.missing ?? 0),
    run: async (tenantId, { auditor, log }) => securityService
      .syncDomainAuthentication(tenantId, { auditor, log }),
  },
  {
    key: 'registrarFacts',
    integration: 'synergy',
    name: 'Domain and certificate facts',
    kind: 'registrar_refresh',
    scheduleKey: 'registrar_refresh_schedule',
    reads: 'Every domain and certificate Synergy hold, put onto the records we have already written down: when each expires, whether it renews itself, its registry status and where it is delegated. It also refreshes the registrar screen, so opening that screen stops being a ten second wait on Synergy.',
    // Weekly rather than nightly. A domain expiry moves on the scale of
    // months and auto renew changes when somebody changes it, so asking
    // every night would be 364 reads a year to learn nothing.
    defaultSchedule: WEEKLY_SCHEDULE,
    // Writes nothing new. It updates the imported fields on records that
    // already exist, and names the ones Synergy no longer hold rather
    // than deleting them.
    creates: false,
    ownsRunRow: false,
    run: async (tenantId, { auditor }) => {
      const result = await registrarService.refreshDomains(auditor, tenantId);
      return result.counts;
    },
  },
];

// Which imports an integration has been told to run, as one settings row
// per integration: { clients: true, assets: false, ... }. An absent row
// means nobody has been asked, which is not the same as everything being
// off, and the screens draw those two differently.
export function enabledKey(integrationKey) {
  return `${integrationKey}_imports_enabled`;
}

export const IMPORTS_BY_KEY = new Map(IMPORTS.map((row) => [row.key, row]));
export const IMPORTS_BY_KIND = new Map(IMPORTS.map((row) => [row.kind, row]));

export function importsFor(integrationKey) {
  return IMPORTS.filter((row) => row.integration === integrationKey);
}

export function connectorFor(importRow) {
  return INTEGRATIONS.find((i) => i.key === importRow.integration)?.connector ?? null;
}
