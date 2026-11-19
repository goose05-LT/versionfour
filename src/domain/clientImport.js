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
  // Inactive clients still come in, marked inactive. They do not vanish:
  // offboarding takes months and the documentation is needed throughout.
  includeInactive: true,
  // An accounts-only shell is a billing record, not infrastructure.
  excludeAccountsOnly: true,
});

export function normaliseFilter(filter) {
  const source = filter ?? {};
  const ids = Array.isArray(source.topLevelIds) ? source.topLevelIds : DEFAULT_FILTER.topLevelIds;
  return {
    topLevelIds: [...new Set(ids.map((n) => Number.parseInt(n, 10)).filter(Number.isFinite))]
      .sort((a, b) => a - b),
    includeInactive: source.includeInactive !== false,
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
    body: {
      customerRelationship: Array.isArray(raw.customer_relationship)
        ? raw.customer_relationship.map((r) => ({ id: r?.id ?? null, name: cleanName(r?.name) }))
        : [],
      // Present on every record and 0 on everything sampled. Carried, not
      // relied on, until a non-zero turns up.
      customerType: intOrNull(raw.customertype),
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

  if (rules.excludeAccountsOnly && client.isAccount) {
    return { include: false, reason: 'is an accounts-only shell' };
  }

  if (client.haloInactive && !rules.includeInactive) {
    return { include: false, reason: 'is inactive in Halo' };
  }

  return {
    include: true,
    reason: client.haloInactive ? 'imported, inactive in Halo' : 'imported',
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
export function planImport(haloClients, existing = [], filter = DEFAULT_FILTER) {
  const rules = normaliseFilter(filter);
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
    const client = normaliseHaloClient(raw);
    if (!client) {
      excluded.push({ client: null, raw, reason: 'record has no usable id' });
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
