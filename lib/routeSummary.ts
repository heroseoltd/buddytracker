/** One-line facts about a saved route: distance, ascent and walking time. */

import type { SavedTrip } from '@/lib/savedTrips';
import type { PlanRouteSummary } from '@/lib/tripPlanModel';
import { formatTripDistance } from '@/lib/tripSummary';
import { estimateWalkMinutes, formatWalkTime } from '@/lib/walkTime';

export function routeSummary(route: SavedTrip): PlanRouteSummary {
  return {
    name: route.name,
    distanceM: route.distanceM,
    ascentM: route.elevationGainM ?? null,
    minutes: estimateWalkMinutes({
      distanceM: route.distanceM,
      ascentM: route.elevationGainM ?? null,
      descentM: route.elevationLossM ?? null,
    }),
  };
}

export function routeSummaryLine(route: SavedTrip): string {
  const s = routeSummary(route);
  const bits = [formatTripDistance(s.distanceM)];
  if (s.ascentM != null && s.ascentM > 0) bits.push(`${Math.round(s.ascentM)} m up`);
  if (s.minutes > 0) bits.push(formatWalkTime(s.minutes));
  return bits.join(' · ');
}
