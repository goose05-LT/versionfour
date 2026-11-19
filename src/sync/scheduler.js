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
import {
  DEFAULT_SCHEDULE,
  describeNext,
  normaliseSchedule,
  shouldAttempt,
} from '../domain/syncSchedule.js';

export const KIND = 'client_import';
export const SCHEDULE_KEY = 'client_import_schedule';

// Checked every minute. The decision is cheap and the claim is one INSERT
// that usually conflicts, so this costs almost nothing.
const TICK_MS = 60_000;

let timer = null;
let ticking = false;

export async function getSchedule(tenantId) {
  const row = await settingsStore.get(tenantId, SCHEDULE_KEY);
  return {
    schedule: normaliseSchedule(row?.value ?? {
      ...DEFAULT_SCHEDULE,
      // The off switch defaults to on in production and off locally. A
      // setting that must be remembered in production is a setting that
      // will be forgotten.
      enabled: config.syncEnabled,
    }),
    version: row?.version ?? null,
    isDefault: !row,
  };
}

export async function saveSchedule(tenantId, schedule, { version = null } = {}) {
  const cleaned = normaliseSchedule(schedule);
  const row = await settingsStore.put(tenantId, SCHEDULE_KEY, cleaned, { version });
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
export async function runImport(tenantId, { runRow, auditor, log = console }) {
  const startedAt = Date.now();
  try {
    const result = await apply(auditor, tenantId, {});
    const detail = {
      clientsCreated: result.applied.created,
      clientsUpdated: result.applied.updated,
      sitesCreated: result.applied.sitesCreated,
      sitesUpdated: result.applied.sitesUpdated,
      clientsExcluded: result.counts.excluded,
      notTouched: result.applied.notTouched,
      tookMs: Date.now() - startedAt,
    };
    await syncRunStore.finish(runRow.id, { outcome: 'ok', detail });
    log.info(`[sync] ${runRow.trigger} run ok: ${detail.clientsCreated} clients created, ${detail.sitesCreated} sites created, ${detail.tookMs}ms`);
    return { ok: true, detail };
  } catch (err) {
    // A failure writes a row too. This is the case the table exists for.
    await syncRunStore.finish(runRow.id, {
      outcome: 'error',
      detail: { tookMs: Date.now() - startedAt },
      error: err.message,
    }).catch(() => {});
    await record({
      tenantId,
      action: Actions.SYNC_FAILED,
      outcome: 'error',
      actorLabel: runRow.trigger === 'schedule' ? 'scheduler' : null,
      objectType: 'sync_run',
      objectId: runRow.id,
      detail: { reason: err.message, trigger: runRow.trigger },
    }).catch(() => {});
    log.error(`[sync] ${runRow.trigger} run FAILED: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

export async function tick(tenantId, { now = Date.now(), log = console } = {}) {
  const { schedule } = await getSchedule(tenantId);

  // A row stuck in "running" means a process died partway. Left alone it
  // holds that day's claim forever and the sync stops without a sound.
  const stale = await syncRunStore.releaseStale(tenantId);
  for (const row of stale) {
    log.warn(`[sync] released a stale run from ${row.runDate ?? 'a manual run'}`);
    if (row.runDate) await syncRunStore.releaseAbandonedDate(tenantId, row.kind, row.runDate);
  }

  const decision = shouldAttempt(now, schedule);
  if (!decision.attempt) return { ran: false, reason: decision.reason };

  // Nothing to sync against, and failing once an hour forever is noise
  // rather than information.
  const connector = await connectorStore.findForUse(tenantId, 'psa', 'halo');
  if (!connector || !connector.enabled) {
    return { ran: false, reason: 'Halo is not connected' };
  }

  const runRow = await syncRunStore.claimScheduledRun(tenantId, KIND, decision.runDate);
  if (!runRow) {
    // Another instance holds today. Correct, not an error.
    return { ran: false, reason: 'today is already claimed' };
  }

  log.info(`[sync] claimed ${decision.runDate}: ${decision.reason}`);
  const result = await runImport(tenantId, {
    runRow,
    auditor: schedulerAuditor(runRow.id),
    log,
  });
  return { ran: true, ...result };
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
