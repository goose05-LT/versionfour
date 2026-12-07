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

// --- where one client stands against every standard -------------------------
//
// Glyn, 07/12/2026: "Processes on the other hand, should be something
// that shows client level override and our processing standards. Or
// maybe it would be exceptions. I dont know."
//
// It is exceptions, and it is the same idea documents already use for
// the guides that apply everywhere. A client either follows the way
// we do a thing, does it their own way, or does not do it at all, and
// those three are what the screen has to say.
//
// The screen used to list only the processes adopted for a client,
// which answers "what have we set up here" and leaves the more useful
// question unasked. "We do not run offboarding for this client" is
// invisible when the only thing drawn is a list of what we do run,
// and an absence nobody can see is an absence nobody fixes.
//
// Four standings:
//
//   follows     adopted from the standard and identical to it
//   changed     adopted and departed from, with the differences named
//   clientOnly  a process this client has and the standard does not
//   notAdopted  a standard we do not do here
//
// notAdopted is not a failing. Plenty of standards do not apply to a
// client who has no servers, and the point is that somebody can see
// the decision rather than infer it from a gap.

export const STANDINGS = Object.freeze([
  { key: 'changed', name: 'Done differently here' },
  { key: 'clientOnly', name: 'Only this client' },
  { key: 'follows', name: 'Follows the standard' },
  { key: 'notAdopted', name: 'Not done here' },
]);

export const STANDING_KEYS = Object.freeze(STANDINGS.map((s) => s.key));

function standingOf(adopted) {
  if (adopted.clientOnly) return 'clientOnly';
  return adopted.divergence?.identical === false ? 'changed' : 'follows';
}

// templates: the standards, as listTemplates returns them.
// adopted:   what listForClient already builds, one row per client process.
export function standingsFor(templates = [], adopted = []) {
  const byTemplate = new Map();
  const rows = [];

  for (const process of adopted) {
    if (process.templateId) byTemplate.set(process.templateId, process);
    rows.push({
      ...process,
      standing: standingOf(process),
      // The number the screen says. It was reading `divergence`
      // itself, which is an object and is always truthy, so every
      // adopted process wore a chip reading "[object Object]
      // differences" whether it had any or not.
      changes: process.divergence?.changes ?? 0,
    });
  }

  for (const template of templates) {
    if (byTemplate.has(template.id)) continue;
    rows.push({
      id: null,
      templateId: template.id,
      templateName: template.name,
      displayName: template.name,
      category: template.category ?? null,
      clientOnly: false,
      stepCount: template.stepCount ?? null,
      divergence: null,
      // Not "no differences". Nobody adopted it, so there is nothing
      // to differ from, and saying "follows the standard exactly"
      // here would be a claim that we do it.
      divergenceText: 'Not adopted for this client.',
      changes: 0,
      standing: 'notAdopted',
    });
  }

  const order = new Map(STANDING_KEYS.map((key, i) => [key, i]));
  rows.sort((a, b) => (order.get(a.standing) ?? 9) - (order.get(b.standing) ?? 9)
    || String(a.displayName ?? '').localeCompare(String(b.displayName ?? '')));

  return rows;
}

// The one line above the list. A client who follows everything should
// read as a client who follows everything, not as four zeroes.
export function describeStandings(rows = []) {
  const n = (key) => rows.filter((r) => r.standing === key).length;
  const changed = n('changed');
  const only = n('clientOnly');
  const notHere = n('notAdopted');
  const follows = n('follows');

  if (!rows.length) return 'There are no standard processes yet.';
  if (!changed && !only && !notHere) {
    return `Follows all ${follows} standard process${follows === 1 ? '' : 'es'}.`;
  }

  const parts = [];
  if (follows) parts.push(`follows ${follows}`);
  if (changed) parts.push(`${changed} done differently`);
  if (only) parts.push(`${only} only here`);
  if (notHere) parts.push(`${notHere} not done here`);
  return `${parts.join(', ')}.`.replace(/^./, (c) => c.toUpperCase());
}
