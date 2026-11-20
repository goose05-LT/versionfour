// Resolving a client's process against the Lindentech standard. Pure: no
// database, no network.
//
// This is the part of phase 4 most likely to be wrong and hardest to see
// going wrong in production, which is why it lives here and has its own
// tests rather than being spread through a query.
//
// The rule it exists to enforce: a client screen must show what is
// standard, what is overridden here and what is extra here, distinguishable
// at a glance. Flattening them into one list loses the only thing that
// matters.

export const ORIGINS = Object.freeze(['standard', 'overridden', 'extra', 'removed']);

function text(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

// A stable reference for a step, used by a checklist run so a run still
// reads correctly after the template is edited underneath it.
export function stepRef(step) {
  if (step.origin === 'extra') return `extra:${step.id}`;
  return `standard:${step.templateStepId ?? step.id}`;
}

// templateSteps: the standard, in position order.
// clientSteps:   ONLY what this client does differently.
//
// Returns every step the client actually follows, in order, each saying
// where it came from. Removed steps come back too, marked removed, because
// "we deliberately do not do this" is worth seeing and is not the same as
// the step never having existed.
export function resolveProcess(templateSteps = [], clientSteps = []) {
  const overrides = new Map();
  const extras = [];

  for (const row of clientSteps ?? []) {
    if (row.action === 'extra') {
      extras.push(row);
      continue;
    }
    if (!row.templateStepId) continue;
    // The database allows one decision per standard step, so a second here
    // would be a bug upstream rather than something to merge.
    overrides.set(row.templateStepId, row);
  }

  const resolved = [];

  for (const step of templateSteps ?? []) {
    const decision = overrides.get(step.id);

    if (!decision) {
      resolved.push({
        key: `standard:${step.id}`,
        templateStepId: step.id,
        origin: 'standard',
        position: step.position,
        title: step.title,
        detail: step.detail ?? null,
        required: step.required !== false,
        reason: null,
        decidedAt: null,
      });
      continue;
    }

    if (decision.action === 'remove') {
      resolved.push({
        key: `standard:${step.id}`,
        templateStepId: step.id,
        origin: 'removed',
        position: step.position,
        // The standard wording is kept, because the point of showing a
        // removed step is saying which standard step is not done.
        title: step.title,
        detail: step.detail ?? null,
        required: false,
        standard: { title: step.title, detail: step.detail ?? null },
        reason: decision.reason ?? null,
        decidedAt: decision.decidedAt ?? null,
      });
      continue;
    }

    resolved.push({
      key: `standard:${step.id}`,
      templateStepId: step.id,
      origin: 'overridden',
      position: step.position,
      title: text(decision.title) ?? step.title,
      detail: text(decision.detail) ?? step.detail ?? null,
      required: decision.required === undefined || decision.required === null
        ? step.required !== false
        : decision.required !== false,
      // Both halves, so a screen can show what the standard says next to
      // what this client does instead.
      standard: { title: step.title, detail: step.detail ?? null },
      reason: decision.reason ?? null,
      decidedAt: decision.decidedAt ?? null,
    });
  }

  for (const extra of extras) {
    resolved.push({
      key: `extra:${extra.id}`,
      templateStepId: null,
      origin: 'extra',
      position: extra.position,
      title: extra.title,
      detail: extra.detail ?? null,
      required: extra.required !== false,
      reason: extra.reason ?? null,
      decidedAt: extra.decidedAt ?? null,
    });
  }

  // Stable: equal positions keep standard before extra, so inserting a step
  // at the same number as a standard one does not shuffle on every read.
  return resolved
    .map((step, index) => ({ step, index }))
    .sort((a, b) => (a.step.position - b.step.position) || (a.index - b.index))
    .map(({ step }) => step);
}

// What a person doing the work actually ticks: everything except the steps
// this client decided not to do.
export function stepsToFollow(resolved) {
  return resolved.filter((step) => step.origin !== 'removed');
}

// The one-line answer to "does this client do it our way?".
export function divergence(resolved) {
  const overridden = resolved.filter((s) => s.origin === 'overridden').length;
  const removed = resolved.filter((s) => s.origin === 'removed').length;
  const extra = resolved.filter((s) => s.origin === 'extra').length;
  const standard = resolved.filter((s) => s.origin === 'standard').length;

  return {
    standard,
    overridden,
    removed,
    extra,
    total: standard + overridden + extra,
    // Follows the standard exactly, which is a different fact from having
    // no steps at all.
    identical: overridden === 0 && removed === 0 && extra === 0,
    changes: overridden + removed + extra,
  };
}

// Said in words, because a row of four numbers is not an answer.
export function describeDivergence(resolved) {
  const d = divergence(resolved);
  if (resolved.length === 0) return 'This process has no steps yet.';
  if (d.identical) return 'Follows the Lindentech standard exactly.';

  const parts = [];
  if (d.overridden > 0) parts.push(`${d.overridden} step${d.overridden === 1 ? '' : 's'} done differently`);
  if (d.removed > 0) parts.push(`${d.removed} not done here`);
  if (d.extra > 0) parts.push(`${d.extra} extra`);
  return parts.join(', ');
}

// Changing the standard has to be visible on every client that inherits it,
// and must not silently change one that overrode that step. This answers
// "who is affected" before somebody edits a standard step.
//
// clientProcesses: [{ clientId, clientName, clientProcessId, steps }]
export function impactOfTemplateStepChange(templateStepId, clientProcesses = []) {
  const inherits = [];
  const overridden = [];
  const removed = [];

  for (const cp of clientProcesses) {
    const decision = (cp.steps ?? []).find((s) => s.templateStepId === templateStepId);
    const row = { clientId: cp.clientId, clientName: cp.clientName, clientProcessId: cp.clientProcessId };
    if (!decision) inherits.push(row);
    else if (decision.action === 'remove') removed.push(row);
    else overridden.push(row);
  }

  return {
    inherits,
    overridden,
    removed,
    // The honest headline: this many clients will see the change, and this
    // many will not because somebody already decided otherwise.
    willChange: inherits.length,
    willNotChange: overridden.length + removed.length,
  };
}

// The snapshot a checklist run is started from. A template edited halfway
// through a run must not change what somebody already ticked, and must not
// quietly add a step they never saw.
export function snapshotFor(resolved) {
  return stepsToFollow(resolved).map((step, index) => ({
    ref: step.key,
    position: index + 1,
    title: step.title,
    detail: step.detail,
    required: step.required,
    origin: step.origin,
  }));
}

// A run's progress. Skipped is a result and a different one from not having
// got there yet, so the two never share a number.
export function runProgress(snapshot = [], items = []) {
  const byRef = new Map(items.map((item) => [item.stepRef, item]));
  let ticked = 0;
  let skipped = 0;
  let requiredOutstanding = 0;

  for (const step of snapshot) {
    const item = byRef.get(step.ref);
    if (item?.tickedAt) ticked += 1;
    else if (item?.skippedAt) skipped += 1;
    else if (step.required) requiredOutstanding += 1;
  }

  const total = snapshot.length;
  const done = ticked + skipped;
  return {
    total,
    ticked,
    skipped,
    outstanding: total - done,
    requiredOutstanding,
    // Complete means every required step is settled, not that every box is
    // ticked: a skipped step with a reason is a finished decision.
    complete: total > 0 && requiredOutstanding === 0,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}
