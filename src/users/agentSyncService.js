// Halo agents to the people who already have a VersionFour account.
//
// It never creates an account. Administrators pre-create users, and this is
// the rule that makes "signing in with a Lindentech account proves who you
// are, it does not decide you should have an account" still true once a sync
// exists. An agent with no account here is reported, in a list, for an
// administrator to act on or ignore.
//
// What it does write: the team, where that is mapped and the team was not
// set by hand, plus the agent id, job title and what Halo calls their team.

import { getHaloConnector } from '../connectors/index.js';
import * as userStore from '../stores/userStore.js';
import * as accountabilityStore from '../stores/accountabilityStore.js';
import * as syncRunStore from '../stores/syncRunStore.js';
import { normaliseAgents, haloTeamsInUse, planAgentSync, describeSync } from '../domain/agentImport.js';
import { Actions } from '../audit/auditService.js';

export const SYNC_KIND = 'agent_import';

async function readEverything(tenantId) {
  const connector = await getHaloConnector(tenantId);
  if (!connector) {
    const err = new Error('Halo is not connected. Add the credentials in Settings first.');
    err.status = 400;
    throw err;
  }

  const [rows, users, teams, mappings] = await Promise.all([
    connector.listAgents(),
    userStore.list(tenantId),
    accountabilityStore.listTeams(tenantId),
    accountabilityStore.listHaloTeamMap(tenantId),
  ]);

  // Log what was fetched and how many, never what came back.
  console.log(`[agents] fetched ${rows.length} agents from Halo`);

  const agents = normaliseAgents(rows);
  const teamNames = new Map(teams.map((team) => [team.id, team.name]));
  const plan = planAgentSync(agents, users, mappings, teamNames);

  return { agents, users, teams, mappings, plan };
}

// What a sync would do, without doing any of it.
export async function preview(tenantId) {
  const { agents, teams, mappings, plan } = await readEverything(tenantId);
  const mapped = new Set(mappings.map((m) => m.haloTeamName.toLowerCase()));

  const live = agents.filter((agent) => !agent.disabled);

  return {
    agentCount: agents.length,
    // Still here and long gone are different numbers, and the screen says
    // both rather than one big one.
    liveAgentCount: live.length,
    leaverCount: agents.length - live.length,
    // Every Halo team an agent is actually in, whether or not it is mapped,
    // so the screen is the list of decisions rather than a list of errors.
    haloTeams: haloTeamsInUse(agents).map((row) => {
      const mapping = mappings.find(
        (m) => m.haloTeamName.toLowerCase() === row.name.toLowerCase(),
      );
      return {
        ...row,
        // Three states, kept apart: nobody has decided, mapped to a team,
        // and deliberately mapped to nothing.
        decided: mapped.has(row.name.toLowerCase()),
        mappingId: mapping?.id ?? null,
        teamId: mapping?.teamId ?? null,
        teamName: mapping?.teamName ?? null,
      };
    }),
    teams: teams.map((team) => ({ id: team.id, name: team.name, userCount: team.userCount })),
    willSet: plan.willSet,
    conflicts: plan.conflicts,
    unmappedTeams: plan.unmappedTeams,
    mappedToNothing: plan.mappedToNothing.length,
    noTeamInHalo: plan.noTeamInHalo.length,
    disabledInHalo: plan.disabledInHalo,
    duplicates: plan.duplicates,
    agentsWithoutUser: plan.agentsWithoutUser,
    leaversWithoutUser: plan.leaversWithoutUser,
    usersWithoutAgent: plan.usersWithoutAgent,
    unchanged: plan.unchanged,
    matched: plan.matched,
    summary: describeSync(plan),
  };
}

// The apply path works the plan out again here rather than taking the one
// the browser was shown. Never trust a computed value from the client.
// `runRow` is passed by the scheduler, which has already claimed the day.
// Without one this is somebody pressing the button, and the run is recorded
// the same way either way so the two cannot drift apart.
export async function apply(tenantId, { actorUserId = null, auditor = null, runRow = null } = {}) {
  const run = runRow ?? await syncRunStore.startManualRun(tenantId, SYNC_KIND, actorUserId);

  try {
    const { plan } = await readEverything(tenantId);

    let written = 0;
    const failed = [];
    for (const change of plan.changes) {
      try {
        await userStore.applyAgentMatch(tenantId, change);
        written += 1;
      } catch (err) {
        // Best effort, and reported: one person who will not save must not
        // take the rest of the sync down, and must not pass unnoticed.
        failed.push({ name: change.name, reason: err.message });
      }
    }

    const detail = {
      agentsMatched: plan.matched,
      usersWritten: written,
      teamsSet: plan.willSet.length,
      leftAlone: plan.conflicts.length,
      unmappedTeams: plan.unmappedTeams.length,
      agentsWithoutUser: plan.agentsWithoutUser.length,
      failed: failed.length,
    };

    // sync_runs allows running, ok, error or abandoned, and there is no
    // half-way outcome. One person who would not save is an error with the
    // detail beside it, rather than a run that reads as fine.
    await syncRunStore.finish(run.id, {
      outcome: failed.length ? 'error' : 'ok',
      detail,
      error: failed.length
        ? `${failed.length} of ${plan.changes.length} could not be saved`
        : null,
    });
    if (auditor) {
      await auditor.audit({
        action: Actions.AGENT_SYNC_APPLIED,
        outcome: failed.length ? 'error' : 'ok',
        objectType: 'users',
        detail,
      });
    }

    return { ok: true, ...detail, failed, summary: describeSync(plan) };
  } catch (err) {
    await syncRunStore.finish(run.id, { outcome: 'failed', error: err.message });
    throw err;
  }
}
