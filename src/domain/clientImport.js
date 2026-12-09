// The import filter and the import plan. Pure: no database, no network, so
// the rules can be tested against 1,501 rows without touching either.
//
// Halo holds 1,501 clients and Lindentech documents fewer than a hundred.
// The filter is therefore not a setting, it is the feature. Without it
// VersionFour opens on fifteen hundred rows and is useless on the first
// morning, exactly like the ITGlue instance it replaces.

// Confirmed 19/11/2026 against the live tenant. 482 and 722 are the clients
// whose infrastructure Lindentech runs: 63 and 6 of them, 69 in total.
//
// 156 Internal Use Only was tried and dropped. It holds 11 clients and 8 of
// them are junk: "do not use", three test companies, "1 All Clients", a
// DEV CLIENT shell and somebody's email address as a client. Lindentech's
// own record lives in there too, which is the only reason it was considered,
// and that is not worth eight rows a technician has to learn to ignore.
//
// 152 Voice Channel Partners and 153 Adhoc Clients are real infrastructure
// but a business question. All of these are changeable on screen.
export const DEFAULT_FILTER = Object.freeze({
  topLevelIds: Object.freeze([482, 722]),
  // Empty means any. These narrow what the top level gate let through, so
  // leaving them empty is the sane default rather than a broken filter.
  customerTypeIds: Object.freeze([]),
  relationshipIds: Object.freeze([]),
  // Inactive clients still come in, marked inactive. They do not vanish:
  // offboarding takes months and the documentation is needed throughout.
  includeInactive: true,
  // stopped is distinct from inactive: service stopped, client still there.
  includeStopped: true,
  // An accounts-only shell is a billing record, not infrastructure. False on
  // every one of the 1,501 as of 19/11/2026, so this rule currently excludes
  // nothing. Kept because Halo can start setting it at any time.
  excludeAccountsOnly: true,
});

function intList(value, fallback) {
  const source = Array.isArray(value) ? value : fallback;
  return [...new Set((source ?? []).map((n) => Number.parseInt(n, 10)).filter(Number.isFinite))]
    .sort((a, b) => a - b);
}

export function normaliseFilter(filter) {
  const source = filter ?? {};
  return {
    topLevelIds: intList(source.topLevelIds, DEFAULT_FILTER.topLevelIds),
    customerTypeIds: intList(source.customerTypeIds, DEFAULT_FILTER.customerTypeIds),
    relationshipIds: intList(source.relationshipIds, DEFAULT_FILTER.relationshipIds),
    includeInactive: source.includeInactive !== false,
    includeStopped: source.includeStopped !== false,
    excludeAccountsOnly: source.excludeAccountsOnly !== false,
  };
}

// Halo names often carry leading spaces, and the name is not unique.
function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function textOrNull(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function intOrNull(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

// One Halo record to the shape the store writes. Header fields come out as
// columns; everything else goes in body, where it can grow without a
// migration.
export function normaliseHaloClient(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const haloId = intOrNull(raw.id);
  if (haloId === null) return null;

  return {
    haloId,
    name: cleanName(raw.name),
    topLevelId: intOrNull(raw.toplevel_id),
    topLevelName: cleanName(raw.toplevel_name) || null,
    haloInactive: raw.inactive === true,
    stopped: intOrNull(raw.stopped),
    isVip: raw.is_vip === true,
    isAccount: raw.is_account === true,
    itglueId: textOrNull(raw.itglue_id),
    xeroId: textOrNull(raw.xeroid),
    xeroTenantId: textOrNull(raw.xero_tenant_id),
    accountsId: textOrNull(raw.accountsid),
    // Who Halo says the account manager is, as an agent id. Users carry
    // halo_agent_id from the agents import, so this joins exactly rather
    // than matching on a name, and a client Halo names nobody on comes
    // through as null rather than as a guess.
    //
    // Halo writes 0 rather than leaving it empty, and 0 is not an agent.
    // Read off a live client record on 09/12/2026: Bourkes carries
    // accountmanagertech 119 and the field exists on every client.
    //
    // Not a header column on clients and not in changesBetween, because
    // this is not the import's to decide: a person may have typed one,
    // and the house rule is that hand written beats imported. It is
    // written separately, by setHaloAccountManagers, which knows that.
    accountManagerAgentId: intOrNull(raw.accountmanagertech) || null,
    // A non-zero turned up: 25 distinct values across the 1,501, named by
    // Halo's lookup table 33. Filterable, so it is a header field.
    customerType: intOrNull(raw.customertype),
    customerTypeName: null,
    relationshipIds: Array.isArray(raw.customer_relationship)
      ? raw.customer_relationship.map((r) => intOrNull(r?.id)).filter((n) => n !== null)
      : [],
    body: {
      customerRelationship: Array.isArray(raw.customer_relationship)
        ? raw.customer_relationship.map((r) => ({ id: r?.id ?? null, name: cleanName(r?.name) }))
        : [],
      colour: textOrNull(raw.colour),
      logo: textOrNull(raw.logo),
      cautomateId: textOrNull(raw.cautomateid),
      sentinel: {
        subscriptionId: textOrNull(raw.sentinel_subscription_id),
        workspaceName: textOrNull(raw.sentinel_workspace_name),
        resourceGroupName: textOrNull(raw.sentinel_resource_group_name),
      },
    },
  };
}

// Why a record is in or out, in words a person can read on the preview
// screen. A filter nobody can explain is a filter nobody will trust.
export function decide(client, filter = DEFAULT_FILTER) {
  const rules = normaliseFilter(filter);

  if (!client) return { include: false, reason: 'not a client record' };
  if (client.name === '') return { include: false, reason: 'has no name in Halo' };

  // The top level is the gate that does the work. Client id 1 is named
  // "do not use", sits in Internal Use Only, and its inactive flag is
  // false, so a status-only filter imports junk and looks like it worked.
  if (client.topLevelId === null) {
    return { include: false, reason: 'has no top level' };
  }
  if (!rules.topLevelIds.includes(client.topLevelId)) {
    return {
      include: false,
      reason: `top level ${client.topLevelId} is not imported`,
    };
  }

  // Empty means any, so an untouched list never silently imports nothing.
  if (rules.customerTypeIds.length > 0 && !rules.customerTypeIds.includes(client.customerType)) {
    return {
      include: false,
      reason: `customer type ${client.customerTypeName ?? client.customerType ?? 'none'} is not imported`,
    };
  }

  if (rules.relationshipIds.length > 0) {
    const matched = client.relationshipIds.some((id) => rules.relationshipIds.includes(id));
    if (!matched) {
      return { include: false, reason: 'has none of the chosen relationships' };
    }
  }

  if (rules.excludeAccountsOnly && client.isAccount) {
    return { include: false, reason: 'is an accounts-only shell' };
  }

  if (client.haloInactive && !rules.includeInactive) {
    return { include: false, reason: 'is inactive in Halo' };
  }

  // stopped is service stopped, which is not the same fact as inactive.
  if (client.stopped > 0 && !rules.includeStopped) {
    return { include: false, reason: 'has service stopped in Halo' };
  }

  return {
    include: true,
    reason: client.haloInactive ? 'imported, inactive in Halo' : 'imported',
  };
}

// Puts the human names from Halo's lookup tables onto a normalised client,
// so a preview says "Managed Services - Premium" and not "34".
export function label(client, { customerTypes = [], relationships = [] } = {}) {
  if (!client) return client;
  const type = customerTypes.find((t) => t.id === client.customerType);
  return {
    ...client,
    customerTypeName: type ? type.name : null,
    body: {
      ...client.body,
      customerRelationship: client.relationshipIds.map((id) => {
        const match = relationships.find((r) => r.id === id);
        const existing = client.body.customerRelationship.find((r) => r.id === id);
        return { id, name: match?.name ?? existing?.name ?? '' };
      }),
    },
  };
}

// The status a sync is allowed to set. Never archived: that is a person's
// decision about a business relationship, and a nightly job must not make it.
export function statusFor(client) {
  return client.haloInactive ? 'inactive' : 'active';
}

const COMPARED = [
  'name', 'topLevelId', 'topLevelName', 'haloInactive', 'stopped',
  'isVip', 'isAccount', 'itglueId', 'xeroId', 'xeroTenantId', 'accountsId',
  'customerType', 'customerTypeName',
];

// What would actually change, field by field, so the preview can say so
// rather than claiming "updated".
export function changesBetween(existing, incoming) {
  const changes = [];
  for (const field of COMPARED) {
    const before = existing?.[field] ?? null;
    const after = incoming?.[field] ?? null;
    if (before !== after) changes.push({ field, before, after });
  }
  const nextStatus = statusFor(incoming);
  // A sync may move a client to inactive or back. It may not touch archived.
  if (existing && existing.status !== 'archived' && existing.status !== nextStatus) {
    changes.push({ field: 'status', before: existing.status, after: nextStatus });
  }
  return changes;
}

// The preview. Everything the apply would do, decided here so a person can
// look at it first. This is the Runway lesson: show what would change, let
// somebody look, then apply.
//
// haloClients: raw records straight from the API
// existing:    what is already in VersionFour, normalised, keyed by haloId
// selfHaloId:  the Halo client our own company is linked to, if any
export function planImport(haloClients, existing = [], filter = DEFAULT_FILTER, lookups = {}) {
  const rules = normaliseFilter(filter);
  // We are not one of our own clients. Our own company is linked to a
  // Halo client on purpose (migration 041) and is kept out of `existing`
  // on purpose, so without this the record would read as new and the
  // import would offer to create a second us. Checked before the filter
  // so the reason on the preview is the true one rather than whichever
  // rule happened to catch it.
  const selfHaloId = Number.isFinite(lookups.selfHaloId) ? lookups.selfHaloId : null;
  const byHaloId = new Map(
    existing.filter((c) => c.haloId !== null && c.haloId !== undefined)
      .map((c) => [c.haloId, c]),
  );

  const create = [];
  const update = [];
  const unchanged = [];
  const excluded = [];
  const blocked = [];
  const seen = new Set();

  for (const raw of haloClients ?? []) {
    const parsed = normaliseHaloClient(raw);
    if (!parsed) {
      excluded.push({ client: null, raw, reason: 'record has no usable id' });
      continue;
    }
    // Named before deciding, so an exclusion reason reads
    // "Managed Services - Premium is not imported" rather than "34".
    const client = label(parsed, lookups);

    if (selfHaloId !== null && client.haloId === selfHaloId) {
      excluded.push({ client, reason: 'is our own company, not a client' });
      continue;
    }

    const verdict = decide(client, rules);
    if (!verdict.include) {
      excluded.push({ client, reason: verdict.reason });
      continue;
    }

    seen.add(client.haloId);
    const current = byHaloId.get(client.haloId);

    if (!current) {
      create.push({ client, status: statusFor(client), reason: verdict.reason });
      continue;
    }

    const changes = changesBetween(current, client);
    if (current.status === 'archived') {
      // Archived is a human decision and a sync does not undo it. The row is
      // reported so somebody can see Halo and VersionFour disagree.
      blocked.push({ client, current, changes, reason: 'archived here, still in Halo' });
      continue;
    }
    if (changes.length === 0) {
      unchanged.push({ client, current });
      continue;
    }
    update.push({ client, current, changes, status: statusFor(client) });
  }

  // Present here, absent from the filtered Halo set. Never deleted and never
  // silently deactivated: the top level may simply have been changed in Halo,
  // which is not the same fact as the client going away.
  const missing = existing
    .filter((c) => c.haloId !== null && c.haloId !== undefined && !seen.has(c.haloId))
    .filter((c) => c.status !== 'archived')
    .map((current) => ({ current, reason: 'in VersionFour but not in the filtered Halo set' }));

  return {
    filter: rules,
    create,
    update,
    unchanged,
    excluded,
    blocked,
    missing,
    counts: {
      fetched: (haloClients ?? []).length,
      create: create.length,
      update: update.length,
      unchanged: unchanged.length,
      excluded: excluded.length,
      blocked: blocked.length,
      missing: missing.length,
    },
  };
}

// Why each record was excluded, grouped, so a filter can be tuned against
// 1,501 rows without reading 1,501 lines.
export function excludedSummary(plan) {
  const counts = new Map();
  for (const row of plan.excluded) {
    counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
}
