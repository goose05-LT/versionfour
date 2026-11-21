// Importing a plan matrix from a CSV.
//
// Pure. No database, no network, no file system. The whole point is that the
// preview can be trusted, which means the thing that builds it has to be
// testable without any of those.
//
// The shape, which is what a plan matrix looks like in a spreadsheet anyway:
//
//   Band,Inclusion,Description,MSP Core,MSP Complete
//   SECURITY: PROTECT,Multi-factor authentication on every account,,Yes,Yes
//   HELPDESK,Incident response and recovery,,PAYG,Yes
//
// One rule governs everything below: **a value nobody recognises is never
// guessed.** It goes on a list for a person to deal with. An import that
// quietly decides what somebody meant is how a matrix ends up saying the
// opposite of the contract.

export const BAND_HEADERS = /^(band|group|category|section|area|grouping)$/i;
export const INCLUSION_HEADERS = /^(inclusion|inclusions|feature|item|service|what you get|name)$/i;
export const DESCRIPTION_HEADERS = /^(description|detail|details|notes|note)$/i;

// What a cell can say, and the words that mean it. Deliberately explicit:
// adding a synonym is a decision somebody makes, not a regex that drifts.
const VALUES = {
  yes: ['yes', 'y', 'included', 'include', 'true', 'tick', '✓', '✔', '✅', '√'],
  no: ['no', 'n', 'not included', 'excluded', 'exclude', 'false', '✗', '✘', '❌', '-', '—'],
  optional: ['optional', 'opt', 'option'],
  addon: ['addon', 'add-on', 'add on', 'extra'],
  payg: ['payg', 'pay as you go', 'pay-as-you-go', 'paygo', 'per use', 'chargeable'],
  quoted: ['quoted', 'quote', 'on quote', 'by quote'],
  // Out of scope, scoped and quoted as a project. Lindentech's guide calls
  // these BAU projects and infrastructure projects.
  project: [
    'quoted project', 'project', 'projects', 'project work',
    'scoped project', 'sow', 'formal quote',
  ],
};

const LOOKUP = new Map();
for (const [value, words] of Object.entries(VALUES)) {
  for (const word of words) LOOKUP.set(word, value);
}

// 'x' means included in some matrices and excluded in others, and there is no
// way to tell from the file. It is never guessed: the preview asks.
export const AMBIGUOUS = new Set(['x', 'X']);

// --- CSV --------------------------------------------------------------------
//
// Ours, because a CSV parser is forty lines and a dependency is forever.
// Handles quoted fields, embedded commas, embedded newlines and doubled
// quotes, which is the whole of RFC 4180 that anybody actually produces.

export function parseCsv(text) {
  if (typeof text !== 'string') return [];
  const source = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

  while (i < source.length) {
    const char = source[i];

    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }

    if (char === '"') { quoted = true; i += 1; continue; }
    if (char === ',') { row.push(field); field = ''; i += 1; continue; }
    if (char === '\r') { i += 1; continue; }
    if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; i += 1; continue; }

    field += char;
    i += 1;
  }

  row.push(field);
  rows.push(row);

  // Drop trailing blank lines, which every spreadsheet adds.
  while (rows.length && rows.at(-1).every((cell) => !cell.trim())) rows.pop();
  return rows;
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function norm(value) {
  return clean(value).toLowerCase();
}

// --- reading the headings ---------------------------------------------------

export function readColumns(headers = []) {
  const columns = headers.map((header, index) => ({ index, header: clean(header) }));

  const band = columns.find((c) => BAND_HEADERS.test(c.header)) ?? null;
  const inclusion = columns.find((c) => INCLUSION_HEADERS.test(c.header)) ?? null;
  const description = columns.find((c) => DESCRIPTION_HEADERS.test(c.header)) ?? null;

  const taken = new Set([band?.index, inclusion?.index, description?.index].filter((n) => n != null));
  const plans = columns.filter((c) => !taken.has(c.index) && c.header);

  return { band, inclusion, description, plans, columns };
}

// --- the preview ------------------------------------------------------------

// existing: { plans: [{id,name}], groups: [{id,name}], features: [{id,name,groupId}] }
// Matching is by name, case and spacing insensitive, because a spreadsheet
// will never carry an id.
export function planImportPreview(text, existing = {}, options = {}) {
  const rows = parseCsv(text);
  if (!rows.length) {
    return { ok: false, error: 'that file has nothing in it' };
  }

  const [headerRow, ...bodyRows] = rows;
  const columns = readColumns(headerRow);

  if (!columns.inclusion) {
    return {
      ok: false,
      error: 'no inclusion column. One heading has to be Inclusion, Feature, Item or Service',
      headers: headerRow.map(clean),
    };
  }
  if (!columns.plans.length) {
    return {
      ok: false,
      error: 'no plan columns. Every heading after the inclusion is read as a plan',
      headers: headerRow.map(clean),
    };
  }

  const existingPlans = new Map((existing.plans ?? []).map((p) => [norm(p.name), p]));
  const existingGroups = new Map((existing.groups ?? []).map((g) => [norm(g.name), g]));
  const existingFeatures = new Map((existing.features ?? []).map((f) => [norm(f.name), f]));

  const planColumns = columns.plans.map((column) => {
    const match = existingPlans.get(norm(column.header));
    return {
      index: column.index,
      name: column.header,
      planId: match?.id ?? null,
      // A plan the file names and the app does not have is created on apply,
      // and the preview says so rather than dropping the column.
      isNew: !match,
    };
  });

  const bands = new Map();
  const items = [];
  const unrecognised = new Map();
  let ambiguous = 0;

  for (const [rowIndex, raw] of bodyRows.entries()) {
    const name = clean(raw[columns.inclusion.index]);
    if (!name) continue;

    const bandName = columns.band ? clean(raw[columns.band.index]) : '';
    const description = columns.description ? clean(raw[columns.description.index]) : '';

    // A row that is only a band name, which is how a spreadsheet writes a
    // heading row inside the table.
    const hasAnyValue = planColumns.some((p) => clean(raw[p.index]));
    if (!hasAnyValue && !description && bandName && norm(bandName) === norm(name)) {
      continue;
    }

    if (bandName && !bands.has(norm(bandName))) {
      const match = existingGroups.get(norm(bandName));
      bands.set(norm(bandName), { name: bandName, groupId: match?.id ?? null, isNew: !match });
    }

    const existingFeature = existingFeatures.get(norm(name));
    const cells = [];

    for (const plan of planColumns) {
      const rawValue = clean(raw[plan.index]);
      if (!rawValue) {
        // Blank is undecided, which is not a cross and is not an error.
        cells.push({ plan: plan.name, planId: plan.planId, raw: '', included: null, decided: false });
        continue;
      }

      if (AMBIGUOUS.has(rawValue)) {
        const chosen = options.xMeans === 'yes' || options.xMeans === 'no' ? options.xMeans : null;
        ambiguous += 1;
        cells.push({
          plan: plan.name, planId: plan.planId, raw: rawValue,
          included: chosen, decided: Boolean(chosen), ambiguous: true,
        });
        continue;
      }

      const value = LOOKUP.get(norm(rawValue)) ?? null;
      if (!value) {
        unrecognised.set(rawValue, (unrecognised.get(rawValue) ?? 0) + 1);
      }
      cells.push({
        plan: plan.name, planId: plan.planId, raw: rawValue,
        included: value, decided: Boolean(value),
      });
    }

    items.push({
      line: rowIndex + 2,
      name,
      description: description || null,
      band: bandName || null,
      featureId: existingFeature?.id ?? null,
      isNew: !existingFeature,
      cells,
    });
  }

  const counts = {
    inclusions: items.length,
    newInclusions: items.filter((i) => i.isNew).length,
    bands: bands.size,
    newBands: [...bands.values()].filter((b) => b.isNew).length,
    plans: planColumns.length,
    newPlans: planColumns.filter((p) => p.isNew).length,
    cells: items.reduce((n, i) => n + i.cells.filter((c) => c.decided).length, 0),
    undecided: items.reduce((n, i) => n + i.cells.filter((c) => !c.decided && !c.ambiguous && !c.raw).length, 0),
  };

  return {
    ok: true,
    columns: {
      band: columns.band?.header ?? null,
      inclusion: columns.inclusion.header,
      description: columns.description?.header ?? null,
      plans: planColumns.map((p) => ({ name: p.name, isNew: p.isNew })),
    },
    plans: planColumns,
    bands: [...bands.values()],
    items,
    counts,
    // Never guessed. Both of these are shown and the person decides.
    unrecognised: [...unrecognised.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count),
    ambiguous,
    needsXDecision: ambiguous > 0 && options.xMeans !== 'yes' && options.xMeans !== 'no',
  };
}

// What the apply has to do, in the order it has to do it. Pure, so the
// service is a loop over this rather than the place the rules live.
export function planImportSteps(preview) {
  if (!preview?.ok) return [];
  const steps = [];

  for (const band of preview.bands) {
    if (band.isNew) steps.push({ kind: 'band', name: band.name });
  }
  for (const plan of preview.plans) {
    if (plan.isNew) steps.push({ kind: 'plan', name: plan.name });
  }
  for (const item of preview.items) {
    if (item.isNew) {
      steps.push({
        kind: 'inclusion', name: item.name, band: item.band, description: item.description,
      });
    }
    for (const cell of item.cells) {
      if (!cell.decided) continue;
      steps.push({
        kind: 'cell', inclusion: item.name, plan: cell.plan, included: cell.included,
      });
    }
  }

  return steps;
}
