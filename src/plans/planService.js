// Plans and the matrix: orchestration only. The grid is built in
// domain/planMatrix.js, which is pure and tested without a database.

import * as planStore from '../stores/planStore.js';
import { buildMatrix, whatClientGets, matrixSummary } from '../domain/planMatrix.js';
import { normaliseBody, describedness, bodyForStorage } from '../domain/planContent.js';
import { planImportPreview } from '../domain/planImport.js';
import { splitOutClientsWithAPlan } from '../domain/agreementApply.js';
import { getPsaConnector } from '../connectors/index.js';

// The whole grid: plans across the top, features down the side.
//
// scope picks which plans stand beside each other. A legacy matrix is not a
// smaller version of the current one: an archived plan has its own
// inclusions, and showing them next to the plans Lindentech sells today is
// how a grid becomes unreadable. So the rows follow the columns.
export async function matrix(tenantId, { scope = 'current', groupId = null, sort = 'staircase' } = {}) {
  const [allPlans, planGroups, groups, features, values, links, scopes] = await Promise.all([
    planStore.listPlans(tenantId, { scope: 'all' }),
    planStore.listPlanGroups(tenantId),
    planStore.listGroups(tenantId),
    planStore.listFeatures(tenantId),
    planStore.listValues(tenantId),
    planStore.listFeatureLinks(tenantId),
    planStore.listFeatureScopes(tenantId),
  ]);

  const plans = allPlans.filter((p) => {
    if (scope === 'archived' ? !p.retiredAt : (scope !== 'all' && p.retiredAt)) return false;
    if (!groupId) return true;
    if (groupId === 'none') return p.planGroupId == null;
    return String(p.planGroupId ?? '') === String(groupId);
  });

  // An inclusion appears on this grid if it names one of the plan groups
  // shown. Where a row belongs is a decision somebody makes, not something
  // worked out from which cells happen to be filled in: a cross says "we
  // considered this and said no", and drawing one for an inclusion that was
  // never on a legacy plan would be putting words in somebody's mouth.
  //
  // An inclusion that names no group at all is one nobody has filed, and it
  // shows everywhere so it stays visible long enough to be dealt with.
  const scopeOf = new Map();
  for (const row of scopes) {
    const key = String(row.featureId);
    if (!scopeOf.has(key)) scopeOf.set(key, new Set());
    scopeOf.get(key).add(String(row.planGroupId));
  }

  const shownGroups = new Set(plans.map((p) => String(p.planGroupId ?? '')));

  const relevant = features.filter((feature) => {
    const named = scopeOf.get(String(feature.id));
    if (!named || named.size === 0) return true;
    for (const planGroupId of named) if (shownGroups.has(planGroupId)) return true;
    return false;
  });

  const hiddenCount = features.length - relevant.length;
  const unfiledCount = features.filter((f) => !scopeOf.get(String(f.id))?.size).length;

  const linksByFeature = new Map();
  for (const link of links) {
    const key = String(link.featureId);
    if (!linksByFeature.has(key)) linksByFeature.set(key, []);
    linksByFeature.get(key).push(link);
  }

  const withLinks = relevant.map((f) => ({
    ...f,
    links: linksByFeature.get(String(f.id)) ?? [],
    // So the grid can show which inclusions nobody has explained yet. A tick
    // with no explanation is the row worth chasing, and it is invisible
    // otherwise.
    described: describedness(f.body),
  }));
  const grid = buildMatrix({ plans, groups, features: withLinks, values, sort });

  let unexplained = 0;
  let noOutOfScope = 0;
  for (const group of grid.groups) {
    for (const row of group.rows) {
      if (!row.described?.explained) unexplained += 1;
      else if (!row.described.hasOutOfScope) noOutOfScope += 1;
    }
  }

  return {
    ...grid,
    summary: matrixSummary(grid),
    unexplained,
    noOutOfScope,
    scope,
    groupId,
    // The chosen plan group's own name, so a screen reading off this
    // can say which plans a count is about. "3 cells nobody has
    // decided" means something very different once you know it is only
    // counting the current plans and not the four legacy ones.
    planGroupName: groupId && groupId !== 'none'
      ? (planGroups.find((g) => String(g.id) === String(groupId))?.name ?? null)
      : null,
    planGroups: planGroups.map((g) => ({
      id: g.id, key: g.key, name: g.name, description: g.description,
      planCount: g.planCount,
    })),
    ungroupedCount: allPlans.filter((p) => !p.planGroupId && !p.retiredAt).length,
    // Said out loud rather than left to be noticed. A grid that quietly
    // dropped rows is a grid nobody can trust.
    hiddenCount,
    // Inclusions nobody has filed into a plan group. They show on every
    // matrix until somebody says where they belong.
    unfiledCount,
    archivedCount: allPlans.filter((p) => p.retiredAt).length,
    currentCount: allPlans.filter((p) => !p.retiredAt).length,
  };
}

// What one client actually gets, which is the question a technician asks on
// a ticket. Undecided stays undecided: it is not drawn as a cross.
export async function forClient(tenantId, clientId) {
  const [clientPlans, features, values, plans, links, overrides, groups] = await Promise.all([
    planStore.listClientPlans(tenantId, clientId),
    planStore.listFeatures(tenantId),
    planStore.listValues(tenantId),
    planStore.listPlans(tenantId, { scope: 'all' }),
    planStore.listFeatureLinks(tenantId),
    planStore.listClientInclusions(tenantId, clientId),
    // Which group is which. The Security section reads the group mapped
    // to the security technology domain rather than one named 'Security',
    // so a tenant that calls theirs something else still works.
    planStore.listGroups(tenantId),
  ]);

  const linksByFeature = new Map();
  for (const link of links) {
    const key = String(link.featureId);
    if (!linksByFeature.has(key)) linksByFeature.set(key, []);
    linksByFeature.get(key).push(link);
  }

  const gets = whatClientGets({ clientPlans, features, values, plans, overrides })
    .map((entry) => ({ ...entry, links: linksByFeature.get(String(entry.featureId)) ?? [] }));

  const current = clientPlans.filter((cp) => !cp.endedOn);

  return {
    plans: clientPlans,
    onPlan: current.length > 0,
    features: gets,
    groups: groups.map((g) => ({
      id: g.id, name: g.name, domainKey: g.domainKey ?? null, position: g.position,
    })),
    counts: {
      included: gets.filter((g) => g.included === 'yes').length,
      optional: gets.filter((g) => g.included === 'optional').length,
      addon: gets.filter((g) => g.included === 'addon').length,
      payg: gets.filter((g) => g.included === 'payg').length,
      quoted: gets.filter((g) => g.included === 'quoted').length,
      excluded: gets.filter((g) => g.included === 'no').length,
      undecided: gets.filter((g) => !g.decided).length,
      // What this client does differently, which is the number worth seeing.
      overridden: gets.filter((g) => g.origin === 'override').length,
    },
  };
}

// One inclusion, in full: what it means, what links off it, and which plans
// include it. This is the pop-out behind a row name on the grid.
export async function inclusionDetail(tenantId, id) {
  const feature = await planStore.findFeature(tenantId, id);
  if (!feature) return null;

  const [links, plans, values, overriding, planGroups] = await Promise.all([
    planStore.listLinksForFeature(tenantId, id),
    planStore.listPlans(tenantId, { scope: 'all' }),
    planStore.listValues(tenantId),
    planStore.clientsOverriding(tenantId, id),
    planStore.scopesForFeature(tenantId, id),
  ]);

  const byPlan = new Map(values
    .filter((v) => String(v.featureId) === String(id))
    .map((v) => [String(v.planId), v]));

  const inPlans = plans.map((plan) => {
    const value = byPlan.get(String(plan.id));
    return {
      planId: plan.id,
      planName: plan.name,
      planGroupId: plan.planGroupId ?? null,
      planGroupName: plan.planGroupName ?? null,
      included: value?.included ?? null,
      // Undecided, which is not a cross, and says so here too.
      decided: Boolean(value),
      detail: value?.detail ?? null,
    };
  });

  return {
    feature: { ...feature, body: undefined },
    content: normaliseBody(feature.body),
    described: describedness(feature.body),
    links,
    // Only the plans in a group this inclusion appears on. Showing it
    // against a legacy plan it was never part of is the thing this replaced.
    plans: planGroups.length
      ? inPlans.filter((p) => planGroups.some((g) => String(g.planGroupId) === String(p.planGroupId)))
      : inPlans,
    planGroups,
    // Who already does something different here, so a change to the matrix
    // says who it will not reach before it is made.
    overriding,
  };
}

// Save an edited body. Everything goes through the pure module, so what
// reaches the column is the normalised shape and nothing else.
export async function saveInclusionBody(tenantId, id, body, version) {
  return planStore.updateFeature(tenantId, id, { body: bodyForStorage(body) }, version);
}

// --- importing a matrix from a csv ------------------------------------------

// Preview, then apply, which is the house pattern and the Runway lesson:
// show what would change, let a person look at it, then do it.
export async function importPreview(tenantId, text, options = {}) {
  const [plans, groups, features] = await Promise.all([
    planStore.listPlans(tenantId, { scope: 'all' }),
    planStore.listGroups(tenantId),
    planStore.listFeatures(tenantId),
  ]);
  return planImportPreview(text, { plans, groups, features }, options);
}

export async function importApply(tenantId, text, options = {}) {
  const preview = await importPreview(tenantId, text, options);
  if (!preview.ok) {
    const err = new Error(preview.error);
    err.status = 400;
    throw err;
  }
  if (preview.needsXDecision) {
    const err = new Error('the file uses x and nobody has said whether that means included or not');
    err.status = 400;
    throw err;
  }

  const bandIds = new Map();
  const planIds = new Map();
  const featureIds = new Map();

  for (const band of preview.bands) {
    bandIds.set(band.name, band.groupId
      ?? (await planStore.createGroup(tenantId, { name: band.name })).id);
  }
  for (const plan of preview.plans) {
    planIds.set(plan.name, plan.planId
      ?? (await planStore.createPlan(tenantId, {
        key: keyFrom(plan.name),
        name: plan.name,
        position: (preview.plans.indexOf(plan) + 1) * 10,
      })).id);
  }

  let createdInclusions = 0;
  let updatedInclusions = 0;
  let cells = 0;

  for (const item of preview.items) {
    let featureId = item.featureId;
    if (!featureId) {
      const created = await planStore.createFeature(tenantId, {
        key: keyFrom(item.name),
        name: item.name,
        description: item.description,
        groupId: item.band ? bandIds.get(item.band) ?? null : null,
      });
      featureId = created.id;
      createdInclusions += 1;
    } else if (item.band && bandIds.get(item.band)) {
      // An inclusion already here is refiled into the band the file gives it,
      // but its name, its description and everything written about it are
      // left exactly as they are. Hand-written beats imported.
      const existing = await planStore.findFeature(tenantId, featureId);
      if (existing && String(existing.groupId ?? '') !== String(bandIds.get(item.band))) {
        await planStore.updateFeature(
          tenantId, featureId, { groupId: bandIds.get(item.band) }, existing.version,
        );
        updatedInclusions += 1;
      }
    }
    featureIds.set(item.name, featureId);

    for (const cell of item.cells) {
      if (!cell.decided) continue;
      await planStore.setValue(tenantId, planIds.get(cell.plan), featureId, {
        included: cell.included,
      });
      cells += 1;
    }
  }

  return {
    bands: bandIds.size,
    newBands: preview.counts.newBands,
    plans: planIds.size,
    newPlans: preview.counts.newPlans,
    createdInclusions,
    updatedInclusions,
    cells,
    skipped: preview.unrecognised.reduce((n, u) => n + u.count, 0),
  };
}

function keyFrom(name) {
  const slug = String(name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56);
  return `${slug || 'item'}-${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 46656).toString(36)}`;
}

// --- PSA agreements ---------------------------------------------------------
//
// Not Halo agreements. Glyn, 07/12/2026: another MSP on ConnectWise maps its
// own agreement types onto the same plans, so nothing below names a vendor.
// The connector answers in one shape and this reads that shape.
//
// The plan is still VersionFour's own fact. This only ever says that an
// agreement of a given kind suggests a plan: client_plans holds the answer,
// a hand set plan is never replaced by an imported one, and disconnecting
// the PSA takes nobody's plan away.

// The key is the provider and its own two keys, never the names. A subtype
// renamed in the PSA keeps its mapping; a subtype that is genuinely a
// different one does not inherit somebody else's plan.
function pairKey(typeKey, subtypeKey) {
  return `${typeKey ?? ''}::${subtypeKey ?? ''}`;
}

// What the PSA actually has, with counts, so the mapping screen offers real
// type and subtype pairs rather than a free text box. Same shape as the asset
// type map: show what was found, let a person decide what it means.
export async function agreementOptions(tenantId) {
  const { provider, label, connector } = await getPsaConnector(tenantId);

  const agreements = await connector.listAgreements({ includeInactive: true });
  const pairs = new Map();

  for (const row of agreements) {
    const key = pairKey(row.typeKey, row.subtypeKey);
    if (!pairs.has(key)) {
      pairs.set(key, {
        typeKey: row.typeKey,
        typeName: row.typeName,
        subtypeKey: row.subtypeKey,
        subtypeName: row.subtypeName,
        total: 0,
        active: 0,
        clients: new Set(),
        managed: new Set(),
      });
    }
    const pair = pairs.get(key);
    pair.total += 1;
    if (row.active) pair.active += 1;
    if (row.clientExternalId) pair.clients.add(row.clientExternalId);
    if (row.active && row.clientExternalId) pair.managed.add(row.clientExternalId);
  }

  // A PSA will not always say what a subtype means, but it will say who is
  // on it. Three names is usually enough for somebody who knows their own
  // clients to recognise a subtype on sight, which is the difference between
  // a mapping screen that can be used and one that cannot.
  const everyId = [...new Set(agreements.map((a) => a.clientExternalId).filter(Boolean))];
  const known = await planStore.clientsByExternalId(tenantId, provider, everyId);
  const nameByExternal = new Map(known.map((c) => [String(c.externalId), c.name]));

  const mappings = await planStore.listAgreementMappings(tenantId, provider);
  const byPair = new Map(mappings.map((m) => [pairKey(m.typeKey, m.subtypeKey), m]));

  return {
    provider,
    providerLabel: label,
    contracts: agreements.length,
    options: [...pairs.values()]
      .map((pair) => {
        const names = [...pair.managed]
          .map((id) => nameByExternal.get(String(id)))
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b));
        return {
          typeKey: pair.typeKey,
          typeName: pair.typeName,
          subtypeKey: pair.subtypeKey,
          subtypeName: pair.subtypeName,
          // Said plainly rather than left as a blank. A name the PSA would
          // not give us is a different fact from a subtype that has no name.
          namesRead: Boolean(pair.typeName || pair.subtypeName),
          total: pair.total,
          active: pair.active,
          clients: pair.clients.size,
          // Only clients VersionFour actually manages. An agreement against
          // a client nobody imported is counted, never named, because this
          // screen is not a back door into the rest of the PSA.
          managed: names.length,
          sample: names.slice(0, 3),
          mapping: byPair.get(pairKey(pair.typeKey, pair.subtypeKey)) ?? null,
        };
      })
      .sort((a, b) => b.active - a.active || b.total - a.total),
    mappings,
  };
}

// Apply the mappings that are switched on. Preview by default: nothing is
// written unless somebody asks for it, and an existing plan a person put
// there is never replaced.
export async function applyFromAgreements(tenantId, { apply = false } = {}) {
  const { provider, label, connector } = await getPsaConnector(tenantId);

  const [agreements, mappings] = await Promise.all([
    connector.listAgreements({ includeInactive: false }),
    planStore.listAgreementMappings(tenantId, provider),
  ]);

  const on = mappings.filter((m) => m.autoApply);
  if (!on.length) {
    return {
      apply, provider, providerLabel: label,
      mapped: 0, wouldAdd: [], added: 0, unmapped: [], noClient: 0, conflicts: [],
      reason: 'no mapping is switched on',
    };
  }

  const byPair = new Map(on.map((m) => [pairKey(m.typeKey, m.subtypeKey), m]));

  const live = agreements.filter((a) => a.active && a.clientExternalId);
  const externalIds = [...new Set(live.map((a) => a.clientExternalId))];
  const clients = await planStore.clientsByExternalId(tenantId, provider, externalIds);
  const clientByExternal = new Map(clients.map((c) => [String(c.externalId), c]));

  const wanted = new Map();
  const unmapped = new Map();
  let noClient = 0;

  for (const row of live) {
    const mapping = byPair.get(pairKey(row.typeKey, row.subtypeKey));
    if (!mapping) {
      const key = `${row.typeName ?? `type ${row.typeKey ?? 'none'}`} / ${row.subtypeName ?? `subtype ${row.subtypeKey ?? 'none'}`}`;
      unmapped.set(key, (unmapped.get(key) ?? 0) + 1);
      continue;
    }
    const client = clientByExternal.get(String(row.clientExternalId));
    if (!client) { noClient += 1; continue; }

    if (!wanted.has(String(mapping.planId))) wanted.set(String(mapping.planId), new Set());
    wanted.get(String(mapping.planId)).add(client.id);
  }

  // A client already on a plan is not a client to add a second plan to.
  //
  // CLAUDE.md: "Hand written beats imported, and imported never silently
  // overwrites it. If a technician typed something and an import disagrees,
  // that raises a conflict for a person to resolve. It does not win by being
  // newer." bulkAddClientPlans only skips a client already on *that* plan, so
  // without this the import would leave a client holding two contradicting
  // plans with nobody having chosen that. The conflict is reported, in the
  // preview as well as the apply, and the client is left exactly as they are.
  const everyWanted = [...new Set([...wanted.values()].flatMap((ids) => [...ids]))];
  const held = await planStore.livePlansFor(tenantId, everyWanted);
  const { toAdd, conflicts } = splitOutClientsWithAPlan(
    [...wanted].map(([planId, ids]) => ({ planId, clientIds: [...ids] })),
    held,
  );

  const planNameOf = (planId) => on.find((m) => String(m.planId) === String(planId))?.planName ?? null;

  const result = {
    apply, provider, providerLabel: label,
    mapped: 0, wouldAdd: [], added: 0, unmapped: [], noClient,
    conflicts: conflicts.map((c) => ({ ...c, suggestedPlanName: planNameOf(c.suggestedPlanId) })),
  };
  for (const { planId, clientIds: ids } of toAdd) {
    const mapping = on.find((m) => String(m.planId) === planId);
    result.mapped += ids.length;
    if (!ids.length) continue;

    if (!apply) {
      // Which of these are not already on it, worked out without writing a
      // thing. A preview that guesses is not a preview.
      const already = await planStore.clientsAlreadyOnPlan(tenantId, planId, ids);
      result.wouldAdd.push({
        planId,
        planName: mapping?.planName,
        clients: ids.length,
        wouldAdd: ids.length - already.length,
        alreadyOn: already.length,
      });
      continue;
    }

    const done = await planStore.bulkAddClientPlans(tenantId, planId, ids, { source: 'agreement' });
    result.added += done.added;
    result.wouldAdd.push({
      planId, planName: mapping?.planName, clients: ids.length,
      added: done.added, alreadyOn: done.alreadyOn,
    });
  }

  result.unmapped = [...unmapped.entries()]
    .map(([pair, count]) => ({ pair, count }))
    .sort((a, b) => b.count - a.count);

  return result;
}

export async function planDetail(tenantId, id) {
  const plan = await planStore.findPlan(tenantId, id);
  if (!plan) return null;
  const [clients, grid] = await Promise.all([
    planStore.clientsOnPlan(tenantId, id),
    matrix(tenantId),
  ]);

  // Just this plan's column, flattened for the plan page.
  const rows = [];
  for (const group of grid.groups) {
    for (const row of group.rows) {
      const cell = row.cells.find((c) => String(c.planId) === String(id));
      rows.push({
        group: group.name,
        featureId: row.featureId,
        name: row.name,
        description: row.description,
        standardId: row.standardId,
        links: row.links,
        included: cell?.included ?? null,
        decided: cell?.decided ?? false,
        detail: cell?.detail ?? null,
      });
    }
  }

  return { plan, clients, rows };
}
