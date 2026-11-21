// Plans and the matrix: orchestration only. The grid is built in
// domain/planMatrix.js, which is pure and tested without a database.

import * as planStore from '../stores/planStore.js';
import { buildMatrix, whatClientGets, matrixSummary } from '../domain/planMatrix.js';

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

  const withLinks = features.map((f) => ({ ...f, links: linksByFeature.get(String(f.id)) ?? [] }));
  const grid = buildMatrix({ plans, groups, features: withLinks, values });

  return { ...grid, summary: matrixSummary(grid) };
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
