// Client onboarding: orchestration only. The progress and completion rules
// live in domain/onboarding.js, which is pure and tested without a database.

import * as onboardingStore from '../stores/onboardingStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import { snapshotSteps, progress, completionReport } from '../domain/onboarding.js';

export async function templateWithSteps(tenantId, id) {
  const template = await onboardingStore.findTemplate(tenantId, id);
  if (!template) return null;
  const steps = await onboardingStore.templateSteps(tenantId, id);
  return { template, steps };
}

// Start an onboarding. The steps are snapshotted here, so editing the
// template afterwards cannot change what somebody has already signed off or
// add a step they never saw.
export async function start(tenantId, { clientId, templateId, name, ownerUserId, targetDate }) {
  let steps = [];

  if (templateId) {
    const template = await onboardingStore.findTemplate(tenantId, templateId);
    if (!template) {
      const err = new Error('onboarding template not found');
      err.status = 404;
      throw err;
    }
    steps = snapshotSteps(await onboardingStore.templateSteps(tenantId, templateId));
    if (!steps.length) {
      const err = new Error('that onboarding template has no steps yet');
      err.status = 400;
      throw err;
    }
  }

  const run = await onboardingStore.startRun(
    tenantId,
    { clientId, templateId: templateId ?? null, name, ownerUserId, targetDate },
    steps,
  );

  return { onboarding: run, steps: steps.length };
}

export async function runWithProgress(tenantId, id) {
  const run = await onboardingStore.findRun(tenantId, id);
  if (!run) return null;

  // Teams and roles together, because a step names either and the report
  // asks the same question of both: who owes this.
  const [steps, teams, roles] = await Promise.all([
    onboardingStore.runSteps(tenantId, id),
    onboardingStore.listTeams(tenantId),
    accountabilityStore.listRoles(tenantId),
  ]);

  return {
    onboarding: run,
    steps,
    progress: progress(steps),
    report: completionReport(run, steps, [...teams, ...roles]),
  };
}

// Marking the last required step done does not silently finish the run. A
// person says it is finished, because the completion report is a statement
// somebody is making, not a side effect.
export async function settle(tenantId, stepId, data) {
  const step = await onboardingStore.settleStep(tenantId, stepId, data, data.version);
  const steps = await onboardingStore.runSteps(tenantId, step.onboardingId);
  return { step, progress: progress(steps) };
}

export async function report(tenantId, id) {
  const result = await runWithProgress(tenantId, id);
  return result ? result.report : null;
}
