// The scheduled sync.
//
// Everything before this phase was a button. The four properties below are
// not optional, and each one is here because of a specific way this goes
// wrong at 3am with nobody watching.

import config from '../config.js';
import * as settingsStore from '../stores/settingsStore.js';
import * as syncRunStore from '../stores/syncRunStore.js';
import * as connectorStore from '../stores/connectorStore.js';
import { record, Actions } from '../audit/auditService.js';
import { apply } from '../clients/clientImportService.js';
import { IMPORTS, connectorFor, importsFor, enabledKey } from './imports.js';
import { enabledImports } from '../domain/importReadiness.js';
import {
  DEFAULT_SCHEDULE,
  describeNext,
  normaliseSchedule,
  shouldAttempt,
} from '../domain/syncSchedule.js';
import { outcomeOf } from '../domain/syncOutcome.js';

// Kept so anything still importing them keeps working. The client import is
// one of several now, and the list is in imports.js.
export const KIND = 'client_import';
export const SCHEDULE_KEY = 'client_import_schedule';

// Checked every minute. The decision is cheap and the claim is one INSERT
// that usually conflicts, so this costs almost nothing.
const TICK_MS = 60_000;

let timer = null;
let ticking = false;

// An import nobody has configured has no schedule rather than a default
// one that silently runs. The client import is the exception, and only
// because it has had one since before the others existed: its off switch
// defaults to on in production, because a setting that has to be remembered
// in production is a setting that will be forgotten.
//
// For the newer imports the default is off. Turning on a nightly job that
// writes to every client's records is a decision somebody takes, not one
// they inherit from a deploy.
function defaultFor(scheduleKey) {
  // An import can say what rhythm suits it. The registrar one is weekly,
  // because a domain expiry moves on the scale of months. The default is
  // still off either way: a schedule is a decision somebody takes, not
  // one they inherit from a deploy.
  const row = IMPORTS.find((i) => i.scheduleKey === scheduleKey);
  return {
    ...DEFAULT_SCHEDULE,
    ...(row?.defaultSchedule ?? {}),
    enabled: scheduleKey === SCHEDULE_KEY ? config.syncEnabled : false,
  };
}

export async function getSchedule(tenantId, scheduleKey = SCHEDULE_KEY) {
  const row = await settingsStore.get(tenantId, scheduleKey);
  return {
    schedule: normaliseSchedule(row?.value ?? defaultFor(scheduleKey)),
    version: row?.version ?? null,
    // Absent is not empty: never configured and configured-to-the-default
    // are different facts, and the screen shows which.
    isDefault: !row,
  };
}

export async function saveSchedule(tenantId, schedule, { version = null, scheduleKey = SCHEDULE_KEY } = {}) {
  const cleaned = normaliseSchedule(schedule);
  const row = await settingsStore.put(tenantId, scheduleKey, cleaned, { version });
  return { schedule: cleaned, version: row.version, isDefault: false };
}

// A scheduled run has no request and no person behind it, so the audit entry
// is attributed to the scheduler rather than borrowing somebody's identity.
function schedulerAuditor(runId) {
  return {
    audit: (entry) => record({
      ...entry,
      actorUserId: null,
      actorLabel: 'scheduler',
      detail: { ...(entry.detail ?? {}), runId, trigger: 'schedule' },
    }),
  };
}

// The one place a run actually happens, scheduled or manual, so the two
// cannot drift apart.
// The run row is written by clientImportService.apply, which is the only
// place an import is applied. This wrapper exists to pass the claimed row
// in, and to turn a throw into something the caller can report rather than
// a scheduler tick dying.
export async function runImport(tenantId, { runRow = null, auditor, log = console }) {
  try {
    const result = await apply(auditor, tenantId, { runRow });
    const detail = {
      clientsCreated: result.applied.created,
      clientsUpdated: result.applied.updated,
      sitesCreated: result.applied.sitesCreated,
      sitesUpdated: result.applied.sitesUpdated,
    };
    log.info(`[sync] run ok: ${detail.clientsCreated} clients created, ${detail.sitesCreated} sites created`);
    return { ok: true, runId: result.runId, detail };
  } catch (err) {
    if (runRow) {
      // A scheduled failure has nobody watching, so it gets its own audit
      // entry alongside the run row.
      await record({
        tenantId,
        action: Actions.SYNC_FAILED,
        outcome: 'error',
        actorLabel: 'scheduler',
        objectType: 'sync_run',
        objectId: runRow.id,
        detail: { reason: err.message, trigger: 'schedule' },
      }).catch(() => {});
    }
    log.error(`[sync] run FAILED: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// One import, scheduled or pressed. The run row is finished here unless the
// import writes its own, which the client and agent ones do because they
// record a shape the generic wrapper could not describe. A failure is
// recorded against the row and the audit log rather than thrown at a tick
// that would then die.
export async function runOne(tenantId, importRow, { runRow, auditor, log = console }) {
  try {
    // `log` passed through, so a per-client failure an import catches and
    // counts also says so where somebody can read it. Without it the
    // log.warn calls inside the imports never fired at all.
    const detail = await importRow.run(tenantId, { auditor, runRow, log });
    const outcome = outcomeOf(detail, importRow.failures);
    if (!importRow.ownsRunRow) {
      await syncRunStore.finish(runRow.id, { outcome, detail: detail ?? {} });
    }
    if (outcome === 'partial') {
      log.warn(`[sync] ${importRow.key} PARTIAL: ${JSON.stringify(detail)}`);
    } else {
      log.info(`[sync] ${importRow.key} ok`);
    }
    return { ok: true, outcome, detail };
  } catch (err) {
    if (!importRow.ownsRunRow) {
      await syncRunStore.finish(runRow.id, { outcome: 'error', error: err.message });
    }
    await record({
      tenantId,
      action: Actions.SYNC_FAILED,
      outcome: 'error',
      actorLabel: 'scheduler',
      objectType: 'sync_run',
      objectId: runRow.id,
      detail: { reason: err.message, trigger: 'schedule', import: importRow.key },
    }).catch(() => {});
    log.error(`[sync] ${importRow.key} FAILED: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

export async function tick(tenantId, { now = Date.now(), log = console } = {}) {
  // A row stuck in "running" means a process died partway. Left alone it
  // holds that day's claim forever and the sync stops without a sound.
  const stale = await syncRunStore.releaseStale(tenantId);
  for (const row of stale) {
    log.warn(`[sync] released a stale run from ${row.runDate ?? 'a manual run'}`);
    if (row.runDate) await syncRunStore.releaseAbandonedDate(tenantId, row.kind, row.runDate);
  }

  // Each import decides for itself. One of them being switched off, or its
  // connector not being configured, has nothing to do with the others.
  const outcomes = [];
  for (const importRow of IMPORTS) {
    // Turned on when the integration was set up. A schedule is not
    // permission: somebody could have left a schedule behind and then
    // turned the import off, and the off switch has to win.
    const chosen = await settingsStore.value(
      tenantId, enabledKey(importRow.integration), null,
    );
    const { enabled } = enabledImports(chosen, importsFor(importRow.integration));
    if (!enabled.has(importRow.key)) {
      outcomes.push({ key: importRow.key, ran: false, reason: 'not turned on for this integration' });
      continue;
    }

    const { schedule } = await getSchedule(tenantId, importRow.scheduleKey);
    const decision = shouldAttempt(now, schedule);
    if (!decision.attempt) {
      outcomes.push({ key: importRow.key, ran: false, reason: decision.reason });
      continue;
    }

    // Nothing to sync against, and failing once an hour forever is noise
    // rather than information.
    const needs = connectorFor(importRow);
    const connector = needs
      ? await connectorStore.findForUse(tenantId, needs.kind, needs.provider)
      : null;
    if (!connector || !connector.enabled) {
      outcomes.push({ key: importRow.key, ran: false, reason: `${needs?.provider ?? 'the connector'} is not connected` });
      continue;
    }

    const runRow = await syncRunStore.claimScheduledRun(tenantId, importRow.kind, decision.runDate);
    if (!runRow) {
      // Another instance holds today. Correct, not an error.
      outcomes.push({ key: importRow.key, ran: false, reason: 'today is already claimed' });
      continue;
    }

    log.info(`[sync] claimed ${importRow.key} for ${decision.runDate}: ${decision.reason}`);
    const result = await runOne(tenantId, importRow, {
      runRow, auditor: schedulerAuditor(runRow.id), log,
    });
    outcomes.push({ key: importRow.key, ran: true, ...result });
  }

  const ran = outcomes.filter((o) => o.ran);
  // The shape the single-import version returned, so anything reading it
  // still reads the same thing, with the per-import detail beside it.
  return {
    ran: ran.length > 0,
    reason: ran.length ? undefined : outcomes.map((o) => `${o.key}: ${o.reason}`).join('; '),
    imports: outcomes,
  };
}

export function start(tenantId, { log = console } = {}) {
  if (timer) return timer;

  const run = () => {
    // Overlapping ticks on one instance would be this process racing itself,
    // which the database would catch but which is pointless work.
    if (ticking) return;
    ticking = true;
    tick(tenantId, { log })
      .catch((err) => log.error(`[sync] tick failed: ${err.message}`))
      .finally(() => { ticking = false; });
  };

  timer = setInterval(run, TICK_MS);
  // Unreffed, or the process ignores SIGTERM and every App Service deploy
  // waits out the shutdown timeout.
  timer.unref();

  getSchedule(tenantId)
    .then(({ schedule }) => {
      log.info(`[sync] scheduler started. ${describeNext(Date.now(), schedule)}`);
    })
    .catch(() => {});

  // One immediate tick, so a process that boots at 9am after an outage picks
  // up the day it missed instead of waiting until tomorrow.
  run();
  return timer;
}

export function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}
