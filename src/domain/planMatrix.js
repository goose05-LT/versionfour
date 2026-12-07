// What each plan includes, and what a client therefore gets.
//
// Pure. The matrix is features down the side and plans across the top, which
// is the licensing grid everybody already knows how to read.
//
// The rule that matters: a cell with no value is undecided, and undecided is
// not a cross. "We have not decided whether this plan includes backups" and
// "this plan does not include backups" are opposite facts, and a technician
// reading the grid at 2am cannot tell them apart unless the grid says so.

// The seven a cell can hold, all of them Lindentech's own words. The plan
// guide's legend is tick, PAYG and No; its grid also uses Quoted for service
// requests and larger changes; and its changes-and-projects section charges
// a BAU or infrastructure project by formal quote.
//
// Quoted and Project are not the same thing. Quoted is work inside the
// service priced per instance. Project is outside the plan, scoped and
// quoted as a project, and a technician reading it knows not to just do it.
export const INCLUSION = ['yes', 'no', 'optional', 'addon', 'payg', 'quoted', 'project'];

// For a client holding more than one plan, which answer wins. Included beats
// available beats chargeable beats out of scope, and a cross never beats
// anything, because "this plan does not include it" says nothing about
// whether they have it another way.
const STRENGTH = { yes: 7, optional: 6, addon: 5, payg: 4, quoted: 3, project: 2, no: 1 };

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

// --- the staircase ----------------------------------------------------------
//
// A plan matrix reads properly when the plan that includes least is on the
// left and the ticks stack down from the top. Every row included everywhere
// comes first, then the rows the second plan adds, then the third, and the
// rows nobody includes fall to the bottom. The ticks end up in a block
// instead of scattered, and what each plan adds over the one before it is
// the shape of the staircase rather than something to work out cell by cell.
//
// Both halves are pure and both are sorted within a band, never across one.
// The bands are how Lindentech files the thing; reordering rows between them
// would be tidying away the structure to make the ticks line up.

// How much a plan includes. Ticks first, then the weaker answers, so a plan
// that includes nothing but offers everything pay-as-you-go still sorts
// below one that includes two things.
export function inclusiveness(planId, rows = []) {
  let included = 0;
  let available = 0;
  for (const row of rows) {
    const cell = row.cells?.find((c) => String(c.planId) === String(planId));
    if (!cell || !cell.decided) continue;
    if (cell.included === 'yes') included += 1;
    else if (cell.included !== 'no') available += 1;
  }
  return { included, available };
}

// Rows every plan has an answer for. A row one plan has not been decided on
// says nothing about how the plans compare, and counting it ranks a plan
// lower for a gap in the data rather than for what it actually includes.
// That is the absent-is-not-empty rule again: an undecided cell is not a
// cross and must not weigh like one.
export function comparableRows(plans = [], rows = []) {
  if (plans.length < 2) return rows;
  return rows.filter((row) => plans.every((plan) => {
    const cell = row.cells?.find((c) => String(c.planId) === String(plan.id));
    return Boolean(cell?.decided);
  }));
}

// Plan groups never interleave. Current plans stand together and legacy
// plans stand together, in group order, whichever way the columns inside a
// group are sorted. A grid with MSP Core, Legacy Premium, MSP Complete side
// by side is sorted correctly and reads as nonsense.
function groupRank(plan) {
  const position = plan.planGroupPosition;
  // Plans in no group go last rather than first, so an unfiled plan does not
  // push the real ones to the right.
  return position === null || position === undefined ? Number.MAX_SAFE_INTEGER : position;
}

// A plan nobody has decided anything for is not a plan that includes
// nothing. It is a plan nobody has filled in, and ranking it as the least
// inclusive would shove a brand new column to the far left and look like a
// bug. Those keep the place somebody put them, and the plans that do have
// answers staircase around them.
export function orderPlansByInclusiveness(plans = [], rows = []) {
  const entered = orderPlansAsEntered(plans);
  // Ranked only on the rows every plan has been decided on, so one half
  // filled row cannot shuffle the columns.
  const basis = comparableRows(entered, rows);

  const scored = entered.map((plan, index) => {
    const counts = inclusiveness(plan.id, basis);
    const anywhere = inclusiveness(plan.id, rows);
    return {
      plan,
      index,
      ...counts,
      known: anywhere.included + anywhere.available > 0,
    };
  });

  const known = scored
    .filter((entry) => entry.known)
    .sort((a, b) => groupRank(a.plan) - groupRank(b.plan)
      || String(a.plan.planGroupId ?? '').localeCompare(String(b.plan.planGroupId ?? ''))
      || a.included - b.included
      || a.available - b.available
      // Ties keep the order somebody set by hand.
      || a.index - b.index);

  const queue = [...known];
  return scored.map((entry) => (entry.known ? queue.shift().plan : entry.plan));
}

// The order somebody set: by plan group, then by the position on each plan.
export function orderPlansAsEntered(plans = []) {
  return [...plans]
    .map((plan, index) => ({ plan, index }))
    .sort((a, b) => groupRank(a.plan) - groupRank(b.plan)
      || String(a.plan.planGroupId ?? '').localeCompare(String(b.plan.planGroupId ?? ''))
      || (a.plan.position ?? 0) - (b.plan.position ?? 0)
      || String(a.plan.name ?? '').localeCompare(String(b.plan.name ?? ''))
      || a.index - b.index)
    .map((entry) => entry.plan);
}

// Which column first says yes. That number is the step of the staircase a
// row sits on.
function firstIncludedAt(row, planOrder) {
  for (const [index, plan] of planOrder.entries()) {
    const cell = row.cells?.find((c) => String(c.planId) === String(plan.id));
    if (cell?.decided && cell.included === 'yes') return index;
  }
  return planOrder.length;
}

function rowStrength(row, planOrder) {
  let total = 0;
  for (const plan of planOrder) {
    const cell = row.cells?.find((c) => String(c.planId) === String(plan.id));
    if (cell?.decided) total += STRENGTH[cell.included] ?? 0;
  }
  return total;
}

export function staircaseRows(rows = [], planOrder = []) {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => firstIncludedAt(a.row, planOrder) - firstIncludedAt(b.row, planOrder)
      || rowStrength(b.row, planOrder) - rowStrength(a.row, planOrder)
      // Stable, so two rows that stack the same way keep the order they were
      // entered in rather than shuffling on every load.
      || a.index - b.index)
    .map((entry) => entry.row);
}

// The whole grid. Groups band it down the left, features are the rows, plans
// are the columns.
//
// sort: 'staircase' orders the columns least inclusive first and stacks the
// ticks down from the top within each band. 'entered' leaves both exactly as
// somebody arranged them.
export function buildMatrix({ plans = [], groups = [], features = [], values = [], sort = 'staircase' } = {}) {
  const byCell = new Map();
  for (const value of values) {
    if (!value) continue;
    byCell.set(cellKey(value.planId, value.featureId), value);
  }

  const columns = orderPlansAsEntered(plans.filter((p) => p));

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
        return {
          planId: plan.id,
          included: null,
          detail: null,
          cadence: null,
          graceDays: null,
          decided: false,
        };
      }
      return {
        planId: plan.id,
        included: value.included,
        detail: value.detail ?? null,
        cadence: value.cadence ?? null,
        // Null means the cadence's own default grace applies. Zero is a
        // real answer and means none, so this cannot use `??` to a number.
        graceDays: value.graceDays ?? null,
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

  // The columns are reordered after the cells are built, so every cell keeps
  // the plan it belongs to and nothing has to be rebuilt.
  let orderedPlans = columns;
  if (sort === 'staircase') {
    const everyRow = rows.flatMap((band) => band.rows);
    orderedPlans = orderPlansByInclusiveness(columns, everyRow);
    const byPlan = new Map(orderedPlans.map((plan, index) => [String(plan.id), index]));
    for (const band of rows) {
      for (const row of band.rows) {
        row.cells.sort((a, b) => (byPlan.get(String(a.planId)) ?? 0) - (byPlan.get(String(b.planId)) ?? 0));
      }
      band.rows = staircaseRows(band.rows, orderedPlans);
    }
  }

  return {
    sort,
    plans: orderedPlans.map((p) => ({
      id: p.id, name: p.name, key: p.key ?? null,
      retiredAt: p.retiredAt ?? null, planGroupId: p.planGroupId ?? null,
      planGroupName: p.planGroupName ?? null, position: p.position ?? 0,
    })),
    groups: rows,
    featureCount: ordered.length,
    cellCount: ordered.length * columns.length,
    // Worth showing. An unfinished matrix is the normal state of a new one,
    // and a grid that hides it looks finished when it is not.
    undecided,
  };
}

// What this client actually gets, across every plan they hold, with
// anything bought or agreed on top.
//
// Overrides are the same shape as a standard's exception one level across. A
// client whose plans all say no to workstation setups but who bought the
// add-on reads as yes **and still shows the plan's answer beside it**, with
// the reason. Flattening those into one value would lose the only
// interesting thing on the row: that this client is different, and why.
export function whatClientGets({
  clientPlans = [], features = [], values = [], plans = [], overrides = [],
} = {}) {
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

  const overrideBy = new Map();
  for (const override of overrides) {
    if (!override?.featureId || !override.included) continue;
    overrideBy.set(String(override.featureId), override);
  }

  return ordered.map((feature) => {
    const candidates = byFeature.get(String(feature.id)) ?? [];
    const best = strongest(candidates);
    const override = overrideBy.get(String(feature.id));

    const base = {
      featureId: feature.id,
      name: feature.name,
      // Which group of the matrix this row belongs to. The client page
      // asks a narrower question of the same rows, so the Security
      // section can be a view rather than a second table.
      groupId: feature.groupId ?? null,
      groupName: feature.groupName ?? null,
      domainId: feature.domainId ?? null,
      standardId: feature.standardId ?? null,
      // What the plans they hold say, kept whether or not it is overridden.
      plan: best
        ? {
          included: best.included,
          decided: true,
          detail: best.detail ?? null,
          cadence: best.cadence ?? null,
          graceDays: best.graceDays ?? null,
          fromPlan: best.planId,
          fromPlanName: planNames.get(String(best.planId)) ?? null,
        }
        : {
          included: null, decided: false, detail: null,
          cadence: null, graceDays: null, fromPlan: null, fromPlanName: null,
        },
    };

    if (override) {
      return {
        ...base,
        included: override.included,
        decided: true,
        detail: override.note ?? null,
        // How often still comes from the plan. A client override answers
        // whether, not how often, so an overridden row that is still
        // included keeps the period it was sold with.
        cadence: base.plan.cadence,
        graceDays: base.plan.graceDays,
        fromPlan: null,
        fromPlanName: null,
        origin: 'override',
        overrideId: override.id ?? null,
        reason: override.reason ?? null,
        note: override.note ?? null,
        decidedBy: override.decidedBy ?? null,
        decidedByName: override.decidedByName ?? null,
        decidedAt: override.decidedAt ?? null,
      };
    }

    return {
      ...base,
      // Not a cross where nobody has said either way for the plans this
      // client is on.
      included: base.plan.included,
      decided: base.plan.decided,
      detail: base.plan.detail,
      // The period comes from the plan even where a client overrides the
      // tick, because how often is a fact about the plan and an override
      // today only answers whether.
      cadence: base.plan.cadence,
      graceDays: base.plan.graceDays,
      fromPlan: base.plan.fromPlan,
      fromPlanName: base.plan.fromPlanName,
      origin: base.plan.decided ? 'plan' : 'none',
      overrideId: null,
      reason: null,
      note: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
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
