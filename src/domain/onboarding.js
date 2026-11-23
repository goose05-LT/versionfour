// Onboarding a client: what has to happen, whose job it is, and whether it
// actually finished.
//
// Pure. Same two rules as a checklist run, because an onboarding is the most
// expensive checklist Lindentech runs:
//
//   The run snapshots its steps when it starts. Editing the template halfway
//   through must not change what somebody has already signed off, or add a
//   step they never saw and then report them as behind.
//
//   Complete means every REQUIRED step is settled, not every box ticked. A
//   step skipped with a reason is settled. A step nobody has touched is not.

export const STATES = ['pending', 'done', 'skipped', 'blocked'];

const SETTLED = new Set(['done', 'skipped']);

// What a run starts with. Positions are renumbered from one so the run reads
// as its own list rather than as a filtered copy of the template.
export function snapshotSteps(templateSteps = []) {
  return [...templateSteps]
    .filter((step) => step && !step.deletedAt)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((step, index) => ({
      templateStepId: step.id,
      stage: step.stage ?? 'general',
      position: index + 1,
      title: step.title,
      detail: step.detail ?? null,
      required: step.required !== false,
      teamId: step.teamId ?? null,
      roleId: step.roleId ?? null,
      domainId: step.domainId ?? null,
      processTemplateId: step.processTemplateId ?? null,
      standardId: step.standardId ?? null,
      state: 'pending',
    }));
}

export function progress(steps = []) {
  let done = 0;
  let skipped = 0;
  let blocked = 0;
  let pending = 0;
  let requiredOutstanding = 0;
  let unassigned = 0;

  for (const step of steps) {
    if (step.state === 'done') done += 1;
    else if (step.state === 'skipped') skipped += 1;
    else if (step.state === 'blocked') blocked += 1;
    else pending += 1;

    if (step.required !== false && !SETTLED.has(step.state)) requiredOutstanding += 1;
    if (!step.teamId && !step.roleId && !step.assigneeUserId) unassigned += 1;
  }

  const total = steps.length;
  const settled = done + skipped;

  return {
    total,
    done,
    skipped,
    blocked,
    pending,
    settled,
    requiredOutstanding,
    // A step with nobody's name against it is the one that does not happen.
    unassigned,
    complete: total > 0 && requiredOutstanding === 0,
    percent: total ? Math.round((settled / total) * 100) : 0,
  };
}

// Whose job a step is: a role if one is named, otherwise the team, and
// neither is not the same as either. A role is the narrower answer, so it
// wins when both are there.
export function stepOwner(step) {
  if (step?.roleId) return { kind: 'role', id: String(step.roleId) };
  if (step?.teamId) return { kind: 'team', id: String(step.teamId) };
  return { kind: null, id: null };
}

// Who still has what. An onboarding stalls on a person, not on a stage.
//
// `owners` is the teams and the roles together, because a step can name
// either and this screen asks the same question of both: who owes this.
export function byOwner(steps = [], owners = []) {
  const byId = new Map(owners.map((r) => [String(r.id), r]));
  const buckets = new Map();

  for (const step of steps) {
    const owner = stepOwner(step);
    const key = owner.id ?? 'unassigned';
    if (!buckets.has(key)) {
      const named = byId.get(key);
      buckets.set(key, {
        ownerKind: owner.kind,
        ownerId: owner.id,
        // Kept for anything still reading it, and it means the same thing
        // it always did: who this step belongs to.
        roleId: owner.kind === 'role' ? owner.id : null,
        teamId: owner.kind === 'team' ? owner.id : null,
        name: named?.name ?? 'Nobody assigned',
        position: named?.position ?? 9999,
        total: 0,
        outstanding: 0,
        blocked: 0,
        steps: [],
      });
    }
    const bucket = buckets.get(key);
    bucket.total += 1;
    if (!SETTLED.has(step.state)) bucket.outstanding += 1;
    if (step.state === 'blocked') bucket.blocked += 1;
    bucket.steps.push(step);
  }

  return [...buckets.values()].sort((a, b) => a.position - b.position
    || String(a.name).localeCompare(String(b.name)));
}

export function byStage(steps = []) {
  const buckets = new Map();
  for (const step of steps) {
    const key = step.stage ?? 'general';
    if (!buckets.has(key)) buckets.set(key, { stage: key, steps: [] });
    buckets.get(key).steps.push(step);
  }
  return [...buckets.values()].map((bucket) => ({
    ...bucket,
    steps: [...bucket.steps].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    progress: progress(bucket.steps),
  }));
}

// The completion report. The useful part of this is not the percentage: it
// is the list of what was deliberately not done and why, because that is the
// thing somebody asks about in six months.
export function completionReport(onboarding, steps = [], owners = []) {
  const overall = progress(steps);

  const skipped = steps
    .filter((s) => s.state === 'skipped')
    .map((s) => ({ title: s.title, note: s.note ?? null, stage: s.stage, settledBy: s.settledBy ?? null }));

  const blocked = steps
    .filter((s) => s.state === 'blocked')
    .map((s) => ({ title: s.title, note: s.note ?? null, stage: s.stage }));

  const outstanding = steps
    .filter((s) => s.state === 'pending')
    .sort((a, b) => Number(b.required !== false) - Number(a.required !== false)
      || (a.position ?? 0) - (b.position ?? 0))
    .map((s) => ({ title: s.title, required: s.required !== false, stage: s.stage, teamId: s.teamId ?? null, roleId: s.roleId ?? null }));

  return {
    onboardingId: onboarding?.id ?? null,
    clientId: onboarding?.clientId ?? null,
    name: onboarding?.name ?? null,
    status: onboarding?.status ?? null,
    startedAt: onboarding?.startedAt ?? null,
    completedAt: onboarding?.completedAt ?? null,
    progress: overall,
    stages: byStage(steps),
    roles: byOwner(steps, owners),
    skipped,
    blocked,
    outstanding,
    // Not the same question as "is it complete". A run can be complete with
    // optional steps outstanding, and saying so is more honest than a tick.
    completeWithExceptions: overall.complete && (skipped.length > 0 || outstanding.length > 0),
  };
}
