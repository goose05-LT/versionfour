// Plans and the matrix: orchestration only. The grid is built in
// domain/planMatrix.js, which is pure and tested without a database.

import * as planStore from '../stores/planStore.js';
import { buildMatrix, whatClientGets, matrixSummary } from '../domain/planMatrix.js';
import { normaliseBody, describedness, bodyForStorage } from '../domain/planContent.js';

// The whole grid: plans across the top, features down the side.
export async function matrix(tenantId) {
  const [plans, groups, features, values, links] = await Promise.all([
    planStore.listPlans(tenantId),
    planStore.listGroups(tenantId),
    planStore.listFeatures(tenantId),
    planStore.listValues(tenantId),
    planStore.listFeatureLinks(tenantId),
  ]);

  const linksByFeature = new Map();
  for (const link of links) {
    const key = String(link.featureId);
    if (!linksByFeature.has(key)) linksByFeature.set(key, []);
    linksByFeature.get(key).push(link);
  }

  const withLinks = features.map((f) => ({
    ...f,
    links: linksByFeature.get(String(f.id)) ?? [],
    // So the grid can show which inclusions nobody has explained yet. A tick
    // with no explanation is the row worth chasing, and it is invisible
    // otherwise.
    described: describedness(f.body),
  }));
  const grid = buildMatrix({ plans, groups, features: withLinks, values });

  let unexplained = 0;
  let noOutOfScope = 0;
  for (const group of grid.groups) {
    for (const row of group.rows) {
      if (!row.described?.explained) unexplained += 1;
      else if (!row.described.hasOutOfScope) noOutOfScope += 1;
    }
  }

  return { ...grid, summary: matrixSummary(grid), unexplained, noOutOfScope };
}

// What one client actually gets, which is the question a technician asks on
// a ticket. Undecided stays undecided: it is not drawn as a cross.
export async function forClient(tenantId, clientId) {
  const [clientPlans, features, values, plans, links] = await Promise.all([
    planStore.listClientPlans(tenantId, clientId),
    planStore.listFeatures(tenantId),
    planStore.listValues(tenantId),
    planStore.listPlans(tenantId),
    planStore.listFeatureLinks(tenantId),
  ]);

  const linksByFeature = new Map();
  for (const link of links) {
    const key = String(link.featureId);
    if (!linksByFeature.has(key)) linksByFeature.set(key, []);
    linksByFeature.get(key).push(link);
  }

  const gets = whatClientGets({ clientPlans, features, values, plans })
    .map((entry) => ({ ...entry, links: linksByFeature.get(String(entry.featureId)) ?? [] }));

  const current = clientPlans.filter((cp) => !cp.endedOn);

  return {
    plans: clientPlans,
    onPlan: current.length > 0,
    features: gets,
    counts: {
      included: gets.filter((g) => g.included === 'yes').length,
      optional: gets.filter((g) => g.included === 'optional').length,
      addon: gets.filter((g) => g.included === 'addon').length,
      excluded: gets.filter((g) => g.included === 'no').length,
      undecided: gets.filter((g) => !g.decided).length,
    },
  };
}

// One inclusion, in full: what it means, what links off it, and which plans
// include it. This is the pop-out behind a row name on the grid.
export async function inclusionDetail(tenantId, id) {
  const feature = await planStore.findFeature(tenantId, id);
  if (!feature) return null;

  const [links, plans, values] = await Promise.all([
    planStore.listLinksForFeature(tenantId, id),
    planStore.listPlans(tenantId),
    planStore.listValues(tenantId),
  ]);

  const byPlan = new Map(values
    .filter((v) => String(v.featureId) === String(id))
    .map((v) => [String(v.planId), v]));

  const inPlans = plans.map((plan) => {
    const value = byPlan.get(String(plan.id));
    return {
      planId: plan.id,
      planName: plan.name,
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
    plans: inPlans,
  };
}

// Save an edited body. Everything goes through the pure module, so what
// reaches the column is the normalised shape and nothing else.
export async function saveInclusionBody(tenantId, id, body, version) {
  return planStore.updateFeature(tenantId, id, { body: bodyForStorage(body) }, version);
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
