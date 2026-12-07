// Processes: the standard, what each client does differently, and the runs
// somebody works through.

import * as processStore from '../stores/processStore.js';
import {
  describeDivergence,
  divergence,
  impactOfTemplateStepChange,
  resolveProcess,
  runProgress,
  snapshotFor,
  standingsFor,
  describeStandings,
  stepsToFollow,
} from '../domain/processInheritance.js';
import { Actions } from '../audit/auditService.js';

// Resolves a client's process against the standard it follows.
export async function clientProcess(tenantId, clientProcessId) {
  const process = await processStore.findClientProcess(tenantId, clientProcessId);
  if (!process) return null;

  const [templateSteps, decisions] = await Promise.all([
    process.templateId ? processStore.templateSteps(tenantId, process.templateId) : [],
    processStore.clientSteps(tenantId, clientProcessId),
  ]);

  const steps = resolveProcess(templateSteps, decisions);

  return {
    process: {
      ...process,
      // Null name means "whatever the template is called", which is only
      // resolvable here.
      displayName: process.name ?? process.templateName ?? 'Untitled process',
      clientOnly: process.templateId === null,
    },
    steps,
    decisions,
    divergence: divergence(steps),
    divergenceText: describeDivergence(steps),
  };
}

export async function listForClient(tenantId, clientId) {
  const processes = await processStore.listClientProcesses(tenantId, clientId);

  // Resolved one at a time rather than in a join, because the resolution is
  // the pure function and this keeps one implementation of it.
  const out = [];
  for (const row of processes) {
    const resolved = await clientProcess(tenantId, row.id);
    out.push({
      id: row.id,
      displayName: resolved.process.displayName,
      category: row.category ?? 'client only',
      clientOnly: row.templateId === null,
      // Which template this is the client's copy of. A document says
      // which process it supports by template id, and without this
      // there is no way to get from "this document is the how-to for
      // the onboarding process" to "start that process for this
      // client", which is the whole point of linking them.
      templateId: row.templateId ?? null,
      templateName: row.templateName ?? null,
      stepCount: stepsToFollow(resolved.steps).length,
      divergence: resolved.divergence,
      divergenceText: resolved.divergenceText,
    });
  }

  // Every standard, not only the ones set up here. A client page that
  // lists what we do for them and nothing else cannot say what we do
  // not do for them, and that is the more useful half of the answer.
  // Only published standards: an unpublished one is a draft of ours
  // and not yet a thing any client is measured against.
  const templates = await processStore.listTemplates(tenantId, { includeUnpublished: false });
  const rows = standingsFor(templates, out);

  return { processes: rows, summary: describeStandings(rows) };
}

// Who is affected, before somebody edits a standard step. Changing the
// standard has to be visible on every client that inherits it, and must not
// silently change one that overrode that step.
export async function impactOfStep(tenantId, templateId, templateStepId) {
  const decisions = await processStore.clientDecisionsForTemplate(tenantId, templateId);
  return impactOfTemplateStepChange(templateStepId, decisions);
}

export async function templateWithSteps(tenantId, templateId) {
  const template = await processStore.findTemplate(tenantId, templateId);
  if (!template) return null;
  const steps = await processStore.templateSteps(tenantId, templateId);
  const decisions = await processStore.clientDecisionsForTemplate(tenantId, templateId);

  return {
    template,
    // Each step says how many clients follow it and how many have decided
    // otherwise, so the consequence of an edit is on screen before the edit.
    steps: steps.map((step) => {
      const impact = impactOfTemplateStepChange(step.id, decisions);
      return { ...step, inheritedBy: impact.willChange, divergedBy: impact.willNotChange };
    }),
    clients: decisions.length,
  };
}

export async function decideStep(req, tenantId, clientProcessId, decision) {
  const saved = await processStore.decideStep(tenantId, clientProcessId, {
    ...decision,
    userId: req.user?.id ?? null,
  });
  const process = await processStore.findClientProcess(tenantId, clientProcessId);

  await req.audit({
    tenantId,
    action: Actions.PROCESS_STEP_DECIDED,
    outcome: 'ok',
    objectType: 'client_process',
    objectId: clientProcessId,
    clientId: process?.clientId ?? null,
    detail: {
      action: decision.action,
      templateStepId: decision.templateStepId ?? null,
      reason: decision.reason,
    },
  });
  return saved;
}

export async function clearDecision(req, tenantId, clientProcessId, stepId) {
  const cleared = await processStore.clearDecision(tenantId, clientProcessId, stepId);
  const process = await processStore.findClientProcess(tenantId, clientProcessId);

  await req.audit({
    tenantId,
    action: Actions.PROCESS_STEP_DECIDED,
    outcome: 'ok',
    objectType: 'client_process',
    objectId: clientProcessId,
    clientId: process?.clientId ?? null,
    detail: { action: 'back to standard', cleared: cleared.action },
  });
  return cleared;
}

// Starting a run takes a snapshot, so a template edited halfway through
// does not change what somebody already ticked or add a step they never saw.
export async function startRun(req, tenantId, clientProcessId, { label = null } = {}) {
  const resolved = await clientProcess(tenantId, clientProcessId);
  if (!resolved) return null;

  const snapshot = snapshotFor(resolved.steps);
  if (snapshot.length === 0) {
    const err = new Error('This process has no steps to follow yet');
    err.status = 400;
    throw err;
  }

  const run = await processStore.startRun(tenantId, {
    clientId: resolved.process.clientId,
    clientProcessId,
    snapshot,
    label,
    userId: req.user?.id ?? null,
  });

  await req.audit({
    tenantId,
    action: Actions.CHECKLIST_STARTED,
    outcome: 'ok',
    objectType: 'checklist_run',
    objectId: run.id,
    clientId: resolved.process.clientId,
    detail: { process: resolved.process.displayName, steps: snapshot.length },
  });

  return run;
}

export async function runWithProgress(tenantId, runId) {
  const run = await processStore.findRun(tenantId, runId);
  if (!run) return null;
  const items = await processStore.runItems(tenantId, runId);
  return {
    run,
    items,
    progress: runProgress(run.stepsSnapshot ?? [], items),
  };
}

export async function markItem(req, tenantId, runId, stepRef, body) {
  const run = await processStore.findRun(tenantId, runId);
  if (!run) return null;
  if (run.completedAt || run.abandonedAt) {
    const err = new Error('This run is finished. Start a new one.');
    err.status = 400;
    throw err;
  }

  const state = ['ticked', 'skipped', 'untouched'].includes(body?.state) ? body.state : 'ticked';
  // Skipping is a result, and one that needs a reason the way an override
  // does. Ticking does not.
  if (state === 'skipped' && !String(body?.skipReason ?? '').trim()) {
    const err = new Error('Say why the step is being skipped');
    err.status = 400;
    throw err;
  }

  const item = await processStore.markItem(tenantId, runId, stepRef, {
    state,
    note: typeof body?.note === 'string' ? body.note.trim() || null : null,
    skipReason: typeof body?.skipReason === 'string' ? body.skipReason.trim() : null,
    userId: req.user?.id ?? null,
  });

  await req.audit({
    tenantId,
    action: Actions.CHECKLIST_TICKED,
    outcome: 'ok',
    objectType: 'checklist_run',
    objectId: runId,
    clientId: run.clientId,
    detail: { stepRef, state, skipReason: body?.skipReason ?? null },
  });

  return runWithProgress(tenantId, runId);
}

export async function finishRun(req, tenantId, runId, { abandoned = false } = {}) {
  const current = await runWithProgress(tenantId, runId);
  if (!current) return null;

  // A run with required steps still untouched is not finished. Skipping one
  // with a reason is a decision; leaving it is not.
  if (!abandoned && !current.progress.complete) {
    const err = new Error(
      `${current.progress.requiredOutstanding} required steps are untouched. Tick them, or skip them with a reason.`,
    );
    err.status = 400;
    throw err;
  }

  const finished = await processStore.finishRun(tenantId, runId, { abandoned });

  await req.audit({
    tenantId,
    action: Actions.CHECKLIST_FINISHED,
    outcome: 'ok',
    objectType: 'checklist_run',
    objectId: runId,
    clientId: current.run.clientId,
    detail: {
      abandoned,
      ticked: current.progress.ticked,
      skipped: current.progress.skipped,
    },
  });

  return finished;
}
