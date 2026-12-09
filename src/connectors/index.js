// The connector registry. One shape for every vendor, so adding one is a
// small file and a line here.
//
// Planned, in order: Halo (PSA), NinjaRMM, Unifi, Meraki.

import * as connectorStore from '../stores/connectorStore.js';
import { createHaloConnector } from './halo/haloConnector.js';
import { createHuntressConnector } from './huntress/huntressConnector.js';
import { createEasyDmarcConnector } from './easydmarc/easydmarcConnector.js';
import { createSynergyConnector } from './synergy/synergyConnector.js';
import { createWhmConnector } from './whm/whmConnector.js';

export class ConnectorNotConfigured extends Error {
  constructor(provider) {
    super(`The ${provider} connector is not configured`);
    this.name = 'ConnectorNotConfigured';
    this.status = 503;
    this.provider = provider;
  }
}

// What the Settings screen draws. `secret` fields are masked on read and
// preserved if blank on write; `req` fields block a save when empty.
//
// `category` groups the catalogue, and it is named for the question a
// person is answering rather than for what the vendor sells. Glyn,
// 09/12/2026: "I think Synergy should fall under domains and hosting and
// sit with Synergy in that section." A registrar and a hosting server
// are two halves of one subject, and somebody chasing down where a
// website lives should find both without knowing which company does
// which.
export const CATALOGUE = [
  {
    kind: 'psa',
    provider: 'halo',
    label: 'HaloPSA',
    category: 'PSA',
    blurb: 'Clients now. Sites, users, assets and knowledge base as the phases land.',
    // Read only. VersionFour documents infrastructure, it does not change it.
    scopes: ['Clients', 'Sites', 'Users', 'Assets', 'Knowledge base'],
    available: true,
    fields: [
      {
        key: 'url',
        label: 'Halo URL',
        req: true,
        placeholder: 'https://lindentech.halopsa.com',
        help: 'The base URL, with no trailing path.',
      },
      {
        key: 'tenant',
        label: 'Tenant',
        req: false,
        help: 'Hosted Halo only. Leave blank for a self hosted instance.',
      },
      { key: 'clientId', label: 'Client ID', req: true },
      {
        key: 'clientSecret',
        label: 'Client secret',
        req: true,
        secret: true,
        help: 'Stored encrypted. Leave blank to keep the current one.',
      },
    ],
  },

  {
    kind: 'security',
    provider: 'huntress',
    label: 'Huntress',
    category: 'Security',
    blurb: 'Which security products a client is actually running, per organisation.',
    // Read only, and enforced by the client rather than by intent: the
    // Huntress API can isolate a machine and delete an account, and
    // huntressClient.js exposes no way to send either.
    scopes: ['Organisations', 'Product usage'],
    available: true,
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        req: true,
        placeholder: 'hk_...',
        help: 'Generated at <subdomain>.huntress.io. Create it under a role with read access only.',
      },
      {
        key: 'apiSecret',
        label: 'API secret',
        req: true,
        secret: true,
        help: 'Stored encrypted. Leave blank to keep the current one.',
      },
    ],
  },

  {
    kind: 'security',
    provider: 'easydmarc',
    label: 'EasyDMARC',
    category: 'Security',
    blurb: 'Whether a client\'s sending domains are published at enforcement, and how much of their mail passes.',
    // Read only, and enforced by an allow list of method and path
    // pairs rather than by the verb: EasyDMARC uses POST for reads,
    // and the same API can delete an organisation and mint a login
    // link into a client's tenancy.
    scopes: ['Organisations', 'Domains'],
    available: true,
    fields: [
      {
        key: 'clientId',
        label: 'Client ID',
        req: true,
        placeholder: 'api.xxxxxxxx',
        help: 'Admin Console, Public API, Generate Key. EasyDMARC have to enable API access for the account first.',
      },
      {
        key: 'clientSecret',
        label: 'Client secret',
        req: true,
        secret: true,
        help: 'Stored encrypted. Leave blank to keep the current one.',
      },
    ],
  },

  {
    kind: 'registrar',
    provider: 'synergy',
    label: 'Synergy Wholesale',
    category: 'Domains and hosting',
    blurb: 'The domains Lindentech hold and the SSL certificates bought against them.',
    // Read only, enforced by an allow list of operation names in
    // synergyClient.js. The same endpoint and the same key can register a
    // domain, renew one at cost, transfer one away and buy a certificate,
    // so "read only by intent" was never going to be enough here.
    scopes: ['Domains', 'SSL certificates', 'Domain categories'],
    available: true,
    fields: [
      {
        key: 'resellerId',
        label: 'Reseller ID',
        req: true,
        help: 'Account Functions, API Information, in the Synergy Wholesale system.',
      },
      {
        key: 'apiKey',
        label: 'API key',
        req: true,
        secret: true,
        help: 'Stored encrypted. Leave blank to keep the current one. Synergy also '
          + 'whitelist by IP, so this server’s outbound addresses have to be '
          + 'added there before anything works.',
      },
    ],
  },

  {
    kind: 'hosting',
    provider: 'whm',
    label: 'cPanel & WHM',
    category: 'Domains and hosting',
    blurb: 'The cPanel accounts on Lindentech\'s own server and the DNS zones it answers for.',
    // Named for the software rather than for VentraIP, who sell the VPS
    // and have no API of their own. VIPcontrol offers none, and
    // "VentraIP Wholesale" is the old name for Synergy Wholesale, which
    // is already the registrar connector above.
    //
    // Read only, enforced by an allow list of function names in
    // whmClient.js. The same endpoint and the same token can suspend an
    // account, change a password, wipe a zone and create hosting, so
    // "read only by intent" was never going to be enough here either.
    scopes: ['cPanel accounts', 'DNS zones'],
    available: true,
    fields: [
      {
        key: 'host',
        label: 'Server hostname',
        req: true,
        placeholder: 'server.example.com.au',
        help: 'The hostname WHM’s certificate is issued for, not the IP address. '
          + 'VersionFour will not skip the certificate check on this one.',
      },
      {
        key: 'port',
        label: 'Port',
        req: false,
        placeholder: '2087',
        help: 'Leave blank for 2087, which is WHM over TLS. 2086 is the same thing '
          + 'in the clear and is not offered.',
      },
      {
        key: 'user',
        label: 'WHM user',
        req: true,
        placeholder: 'root, or a reseller',
        help: 'A reseller with read access is the right answer here. root works and '
          + 'is more than this needs.',
      },
      {
        key: 'apiToken',
        label: 'API token',
        req: true,
        secret: true,
        help: 'WHM, Development, Manage API Tokens. Stored encrypted. Leave blank to '
          + 'keep the current one. Give the token read ACLs only.',
      },
    ],
  },

  // Listed so the roadmap is visible on the screen rather than only in the
  // docs. Not configurable until the phase that builds them lands, and
  // saying so beats a form that silently does nothing. `available: false`
  // is also what makes Test connection a 404 for these, honestly: there is
  // no client written, so there is nothing to test.
  {
    kind: 'rmm',
    provider: 'ninja',
    label: 'NinjaRMM',
    category: 'RMM',
    blurb: 'Devices, patch state and alerts, per organisation.',
    scopes: ['Organisations', 'Devices'],
    available: false,
    phase: 'Phase 5',
    fields: [],
  },
  {
    kind: 'network',
    provider: 'unifi',
    label: 'Unifi',
    category: 'Network',
    blurb: 'Sites, networks, wifi and security, per console.',
    scopes: ['Consoles', 'Sites', 'Networks'],
    available: false,
    phase: 'Phase 5',
    fields: [],
  },
  {
    kind: 'network',
    provider: 'meraki',
    label: 'Meraki',
    category: 'Network',
    blurb: 'Organisations, networks and appliances.',
    scopes: ['Organisations', 'Networks'],
    available: false,
    phase: 'Phase 5',
    fields: [],
  },
];

export function catalogueFor(provider) {
  return CATALOGUE.find((entry) => entry.provider === provider) ?? null;
}

const FACTORIES = {
  halo: createHaloConnector,
  huntress: createHuntressConnector,
  easydmarc: createEasyDmarcConnector,
  synergy: createSynergyConnector,
  whm: createWhmConnector,
};

// The feature service calls this. It returns a connector or throws, and it
// never returns something half configured that fails later and further away.
export async function getConnector(tenantId, { kind, provider }) {
  const row = await connectorStore.findForUse(tenantId, kind, provider);
  if (!row || !row.enabled) throw new ConnectorNotConfigured(provider);

  const entry = catalogueFor(provider);
  const missing = (entry?.fields ?? [])
    .filter((field) => field.req)
    .filter((field) => {
      const value = row.config?.[field.key];
      return value === undefined || value === null || value === '';
    })
    .map((field) => field.label);

  if (missing.length > 0) {
    const err = new ConnectorNotConfigured(provider);
    err.message = `The ${provider} connector is missing: ${missing.join(', ')}`;
    throw err;
  }

  const factory = FACTORIES[provider];
  if (!factory) throw new ConnectorNotConfigured(provider);
  return factory(row.config);
}

export function getHaloConnector(tenantId) {
  return getConnector(tenantId, { kind: 'psa', provider: 'halo' });
}

// Whichever PSA this tenant has switched on, named rather than assumed.
//
// Halo is the only one written so far, but the plan to agreement map has no
// business knowing that: another MSP running ConnectWise maps its own
// agreement types onto the same plans. A feature that only needs "the PSA"
// asks for it this way and reads `provider` to say on screen where the
// answer came from.
//
// Two PSAs at once is not a supported thing, and quietly picking one of them
// would be the wrong kind of helpful, so it is refused by name.
export async function getPsaConnector(tenantId) {
  const providers = await connectorStore.enabledProvidersOfKind(tenantId, 'psa');
  if (providers.length === 0) {
    const err = new ConnectorNotConfigured('psa');
    err.message = 'No PSA is connected';
    throw err;
  }
  if (providers.length > 1) {
    const err = new Error(
      `More than one PSA is switched on (${providers.join(', ')}). `
      + 'Agreements can only be read from one.',
    );
    err.status = 409;
    throw err;
  }
  const [provider] = providers;
  const entry = catalogueFor(provider);
  return {
    provider,
    label: entry?.label ?? provider,
    connector: await getConnector(tenantId, { kind: 'psa', provider }),
  };
}

export function getHuntressConnector(tenantId) {
  return getConnector(tenantId, { kind: 'security', provider: 'huntress' });
}

export function getSynergyConnector(tenantId) {
  return getConnector(tenantId, { kind: 'registrar', provider: 'synergy' });
}

export function getWhmConnector(tenantId) {
  return getConnector(tenantId, { kind: 'hosting', provider: 'whm' });
}

export function getEasyDmarcConnector(tenantId) {
  return getConnector(tenantId, { kind: 'security', provider: 'easydmarc' });
}
