// What each plan includes, and what a client therefore gets.
//
// Pure. The matrix is features down the side and plans across the top, which
// is the licensing grid everybody already knows how to read.
//
// The rule that matters: a cell with no value is undecided, and undecided is
// not a cross. "We have not decided whether this plan includes backups" and
// "this plan does not include backups" are opposite facts, and a technician
// reading the grid at 2am cannot tell them apart unless the grid says so.

// The six a cell can hold. PAYG and Quoted come from Lindentech's own plan
// guide, whose legend is tick, PAYG and No, with Quoted used in the grid for
// service requests and larger changes.
export const INCLUSION = ['yes', 'no', 'optional', 'addon', 'payg', 'quoted'];

// For a client holding more than one plan, which answer wins. Included beats
// available beats chargeable, and a cross never beats anything, because "this
// plan does not include it" says nothing about whether they have it another
// way.
const STRENGTH = { yes: 6, optional: 5, addon: 4, payg: 3, quoted: 2, no: 1 };

export function strongest(values = []) {
  let best = null;
  for (const value of values) {
    if (!value || !value.included) continue;
    if (!best || (STRENGTH[value.included] ?? 0) > (STRENGTH[best.included] ?? 0)) best = value;
  }
  return best;
}

function cellKey(planId, featureId) {
  return `${planId}::${featureId}`;
}

// The whole grid. Groups band it down the left, features are the rows, plans
// are the columns.
export function buildMatrix({ plans = [], groups = [], features = [], values = [] } = {}) {
  const byCell = new Map();
  for (const value of values) {
    if (!value) continue;
    byCell.set(cellKey(value.planId, value.featureId), value);
  }

  const columns = [...plans]
    .filter((p) => p)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || String(a.name ?? '').localeCompare(String(b.name ?? '')));

  const groupById = new Map(groups.map((g) => [String(g.id), g]));
  const banded = new Map();

  const ordered = [...features].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
    || String(a.name ?? '').localeCompare(String(b.name ?? '')));

  let undecided = 0;

  for (const feature of ordered) {
    const groupId = feature.groupId == null ? 'ungrouped' : String(feature.groupId);
    if (!banded.has(groupId)) {
      const group = groupById.get(groupId);
      banded.set(groupId, {
        groupId: feature.groupId ?? null,
        name: group?.name ?? 'Ungrouped',
        domainId: group?.domainId ?? null,
        position: group?.position ?? 9999,
        rows: [],
      });
    }

    const cells = columns.map((plan) => {
      const value = byCell.get(cellKey(plan.id, feature.id));
      if (!value) {
        undecided += 1;
        return { planId: plan.id, included: null, detail: null, decided: false };
      }
      return {
        planId: plan.id,
        included: value.included,
        detail: value.detail ?? null,
        decided: true,
      };
    });

    banded.get(groupId).rows.push({
      featureId: feature.id,
      name: feature.name,
      description: feature.description ?? null,
      domainId: feature.domainId ?? null,
      standardId: feature.standardId ?? null,
      links: feature.links ?? [],
      // Whether anybody has written down what this inclusion means. Passed
      // through rather than computed here, so this module stays about the
      // grid and planContent stays about the content.
      described: feature.described ?? null,
      cells,
    });
  }

  const rows = [...banded.values()].sort((a, b) => a.position - b.position
    || String(a.name).localeCompare(String(b.name)));

  return {
    plans: columns.map((p) => ({ id: p.id, name: p.name, key: p.key ?? null, retiredAt: p.retiredAt ?? null })),
    groups: rows,
    featureCount: ordered.length,
    cellCount: ordered.length * columns.length,
    // Worth showing. An unfinished matrix is the normal state of a new one,
    // and a grid that hides it looks finished when it is not.
    undecided,
  };
}

// What this client actually gets, across every plan they hold. One list a
// technician can read on a ticket without opening a sales document.
export function whatClientGets({ clientPlans = [], features = [], values = [], plans = [] } = {}) {
  const held = new Set(clientPlans
    .filter((cp) => cp && !cp.endedOn)
    .map((cp) => String(cp.planId)));

  const planNames = new Map(plans.map((p) => [String(p.id), p.name]));

  const byFeature = new Map();
  for (const value of values) {
    if (!value || !held.has(String(value.planId))) continue;
    const key = String(value.featureId);
    if (!byFeature.has(key)) byFeature.set(key, []);
    byFeature.get(key).push(value);
  }

  const ordered = [...features].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
    || String(a.name ?? '').localeCompare(String(b.name ?? '')));

  return ordered.map((feature) => {
    const candidates = byFeature.get(String(feature.id)) ?? [];
    const best = strongest(candidates);

    if (!best) {
      return {
        featureId: feature.id,
        name: feature.name,
        domainId: feature.domainId ?? null,
        standardId: feature.standardId ?? null,
        // Not a cross. Nobody has said either way for the plans this client
        // is on.
        included: null,
        decided: false,
        detail: null,
        fromPlan: null,
        fromPlanName: null,
      };
    }

    return {
      featureId: feature.id,
      name: feature.name,
      domainId: feature.domainId ?? null,
      standardId: feature.standardId ?? null,
      included: best.included,
      decided: true,
      detail: best.detail ?? null,
      fromPlan: best.planId,
      fromPlanName: planNames.get(String(best.planId)) ?? null,
    };
  });
}

export function matrixSummary(matrix) {
  if (!matrix) return null;
  const counts = { yes: 0, no: 0, optional: 0, addon: 0, undecided: 0 };
  for (const group of matrix.groups) {
    for (const row of group.rows) {
      for (const cell of row.cells) {
        if (!cell.decided) counts.undecided += 1;
        else counts[cell.included] = (counts[cell.included] ?? 0) + 1;
      }
    }
  }
  return counts;
}

// The features a client's plans include that are evidence for a standard.
// Shaped for alignment.suggestFromPlan, which turns them into suggestions a
// person then confirms.
export function evidenceForStandards(gets = [], features = []) {
  const byFeature = new Map(features.map((f) => [String(f.id), f]));
  return gets
    .filter((entry) => entry.standardId && entry.decided)
    .map((entry) => ({
      planId: entry.fromPlan,
      standardId: entry.standardId,
      included: entry.included,
      featureName: byFeature.get(String(entry.featureId))?.name ?? entry.name,
    }));
}
