// What is left to do on the plans, read off the matrix that is already
// on the screen.
//
// Glyn, 07/12/2026: "back to plans, with a clear setup of the plans and
// what needs doing."
//
// The Plans screen already counted all of this. It counted it into six
// numbers nobody can click, so finding out which inclusion was the
// unexplained one meant querying the API by hand. A number that names
// no row is a number nobody acts on, and six of them across the top of
// a screen read as a dashboard rather than as a list of work.
//
// Scoped to the plan group being looked at, which is the whole point.
// Glyn, 07/12/2026: "we have a lot of clients on legacy plans. However,
// we want to move our clients over. So how much effort do you put in,
// well lets just work on the new plans for now in terms of design etc."
// The four legacy plans hold 148 of the 151 undecided cells. Counting
// them as work to do would bury the three that are actually work to do,
// and archiving them would be a lie about clients who are still on one.
// So they are simply not this list's business while you are looking at
// the current plans.
//
// Here rather than in src/domain because the browser is what runs it,
// and the test imports this same file rather than a copy of it, the way
// finding.js and markdown.js are tested.

// Every job this list knows how to find, in the order a person would
// want to do them. The faults first, because a duplicated row makes
// every other count wrong, then the decisions, then the writing, which
// is the long tail.
export const JOBS = Object.freeze([
  {
    key: 'duplicate',
    name: 'Inclusions listed twice',
    why: 'Two rows with one name is two rows a client reads as two things. Decide which one is real and delete the other.',
  },
  {
    key: 'unfiled',
    name: 'Not filed into a plan group',
    why: 'An inclusion in no plan group shows on every matrix, so it appears on the legacy grid as well as this one.',
  },
  {
    key: 'undecided',
    name: 'Nobody has decided',
    why: 'A blank cell is not a cross. Until somebody says, the client-facing answer is that we do not know.',
  },
  {
    key: 'unexplained',
    name: 'Nothing written about what it covers',
    why: 'A tick with nothing behind it is a tick two people read two ways.',
  },
  {
    key: 'no_out_of_scope',
    name: 'Nothing written as out of scope',
    why: 'That is the half that stops an argument later. What a plan does not include is the part nobody writes down and everybody needs.',
  },
]);

export const JOB_KEYS = Object.freeze(JOBS.map((j) => j.key));

function rowsOf(matrix) {
  return (matrix?.groups ?? []).flatMap((group) => (group.rows ?? []).map((row) => ({
    ...row,
    groupName: group.name,
  })));
}

// The plans this grid is actually about. The matrix already narrows its
// columns to the chosen plan group, so this is just their ids.
function planIdsOf(matrix) {
  return new Set((matrix?.plans ?? []).map((plan) => String(plan.id)));
}

// Two inclusions with the same name, which is a fault rather than a
// decision: nobody means to sell the same thing twice on one grid.
// Compared on the name a person reads, trimmed and case folded, because
// "After-Hours Support" and "After-hours support" are the same row to
// everybody except the database.
export function duplicates(matrix) {
  const byName = new Map();
  for (const row of rowsOf(matrix)) {
    const key = String(row.name ?? '').trim().toLowerCase();
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  return [...byName.values()]
    .filter((rows) => rows.length > 1)
    .map((rows) => ({
      name: rows[0].name,
      groupName: rows[0].groupName,
      featureIds: rows.map((r) => r.featureId),
      count: rows.length,
    }));
}

// Cells on this grid that nobody has answered, gathered by inclusion
// rather than one entry per cell. "DMARC, on all three" is one job.
// Three jobs that happen to share a name is a list nobody finishes.
export function undecided(matrix) {
  const plans = matrix?.plans ?? [];
  const names = new Map(plans.map((plan) => [String(plan.id), plan.name]));
  const mine = planIdsOf(matrix);

  const out = [];
  for (const row of rowsOf(matrix)) {
    const blank = (row.cells ?? [])
      .filter((cell) => mine.has(String(cell.planId)) && !cell.decided)
      .map((cell) => names.get(String(cell.planId)) ?? 'a plan');
    if (blank.length) {
      out.push({
        featureId: row.featureId,
        name: row.name,
        groupName: row.groupName,
        plans: blank,
        all: blank.length === plans.length,
      });
    }
  }
  return out;
}

// Nothing written at all about what the inclusion covers.
export function unexplained(matrix) {
  return rowsOf(matrix)
    .filter((row) => !row.described?.explained)
    .map((row) => ({ featureId: row.featureId, name: row.name, groupName: row.groupName }));
}

// Something written, but only the generous half of it. Separate from
// unexplained on purpose: an inclusion with no out-of-scope text is a
// different and smaller job from one with nothing at all, and lumping
// the two together would make 41 rows look like 42 identical ones.
export function missingOutOfScope(matrix) {
  return rowsOf(matrix)
    .filter((row) => row.described?.explained && !row.described?.hasOutOfScope)
    .map((row) => ({ featureId: row.featureId, name: row.name, groupName: row.groupName }));
}

// Inclusions in no plan group, which the matrix has already counted but
// never named. Only knowable from the count the server sends, because
// the rows themselves do not carry their plan groups.
export function unfiled(matrix) {
  const n = Number(matrix?.unfiledCount ?? 0);
  return n > 0 ? [{ count: n }] : [];
}

// The whole list, in the order above, with the empty jobs left out.
export function worklist(matrix) {
  const found = {
    duplicate: duplicates(matrix),
    unfiled: unfiled(matrix),
    undecided: undecided(matrix),
    unexplained: unexplained(matrix),
    no_out_of_scope: missingOutOfScope(matrix),
  };
  return JOBS
    .map((job) => ({ ...job, items: found[job.key] ?? [] }))
    .filter((job) => job.items.length);
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// The line above the list. Written from the counts, and it says the
// scope out loud, because "3 cells nobody has decided" meant something
// quite different before you knew it was only counting current plans.
export function summarise(matrix) {
  const jobs = worklist(matrix);
  const where = matrix?.planGroupName
    ? `on ${matrix.planGroupName.toLowerCase()}`
    : 'across every plan';

  if (!jobs.length) {
    return `Nothing is outstanding ${where}. Every inclusion is decided on every plan and says what it covers and what it does not.`;
  }

  const total = jobs.reduce((n, job) => n + job.items.length, 0);
  return `${plural(total, 'thing needs', 'things need')} doing ${where}, in ${plural(jobs.length, 'kind', 'kinds')}.`;
}
