// The datasheet for one client: everything their plan commits us to, and
// whether it has happened.
//
// This file does the joining and nothing else. Which commitments a client
// has comes from the plan matrix; whether each is in date comes from the
// pure rules in domain/commitments.js; the events come from the store.
// Keeping the arithmetic out of here is what makes the rules testable
// without a database.

import * as planService from './planService.js';
import * as commitmentStore from '../stores/commitmentStore.js';
import {
  commitmentsFrom, graceFor, periodOf, stateOf, states, tally, worstFirst,
} from '../domain/commitments.js';
import { cadenceName } from '../domain/cadences.js';

// Today as an ISO day, in the tenant's own terms. Passed in by the route so
// the rules never read a clock, and so a test can sit on a boundary.
export function todayISO(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export async function forClient(tenantId, clientId, { today = todayISO() } = {}) {
  const [plan, events] = await Promise.all([
    planService.forClient(tenantId, clientId),
    commitmentStore.listForClient(tenantId, clientId),
  ]);

  const byFeature = new Map();
  for (const event of events) {
    const key = String(event.featureId);
    if (!byFeature.has(key)) byFeature.set(key, []);
    byFeature.get(key).push(event);
  }

  const rows = commitmentsFrom(plan.features).map((feature) => {
    const mine = byFeature.get(String(feature.featureId)) ?? [];
    const state = stateOf(
      { cadence: feature.cadence, graceDays: feature.graceDays, events: mine },
      today,
    );
    return {
      featureId: feature.featureId,
      name: feature.name,
      groupId: feature.groupId ?? null,
      groupName: feature.groupName ?? null,
      cadence: feature.cadence,
      cadenceName: cadenceName(feature.cadence),
      graceDays: graceFor(feature.cadence, feature.graceDays),
      fromPlanName: feature.fromPlanName ?? null,
      origin: feature.origin ?? null,
      // The whole history, so the screen can show when it last happened
      // even for a row that is now overdue.
      events: mine,
      ...state,
    };
  });

  const ordered = worstFirst(rows);

  return {
    today,
    onPlan: plan.onPlan,
    plans: plan.plans,
    rows: ordered,
    // Four counts, kept apart and never added together. A single
    // percentage over measured, evidenced and asserted would be the
    // exact lie this feature exists to prevent.
    grades: tally(ordered),
    states: states(ordered),
    // How many of their inclusions carry no period at all, which is the
    // honest limit of this screen: it can only speak about what somebody
    // has said happens on a schedule.
    withoutCadence: plan.features.filter((f) => f.included === 'yes' && !f.cadence).length,
  };
}

// The period a commitment is currently owed in, so a confirmation records
// the right one rather than whatever quarter the person happens to be
// clicking in.
export function currentPeriod(cadence, today = todayISO()) {
  return periodOf(cadence, today);
}
