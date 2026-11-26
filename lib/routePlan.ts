/**
 * The route planner's model: the stops you tapped, and a leg between each
 * consecutive pair. A leg follows paths when the router found some, or is a
 * straight line when it did not.
 *
 * Keeping stops and legs apart is what lets one stop be moved or removed
 * without redrawing the rest, and lets the screen say which parts are guessed.
 * Pure: the router is passed in, so this runs in tests without a network.
 */

import { distanceM } from './bearing.ts';

export type LngLat = [number, number];

export type PlanLeg = {
  /** From one stop to the next, both ends included. */
  coordinates: LngLat[];
  /** False for a straight line where no path was found. */
  routed: boolean;
  /** Metres of a routed leg that are straight joins to a stop off any path. */
  offPathM?: number;
};

export type RoutePlan = {
  stops: LngLat[];
  /** Always `stops.length - 1` legs (none for zero or one stop). */
  legs: PlanLeg[];
};

export type LegRouter = (a: LngLat, b: LngLat) => Promise<PlanLeg>;

export const EMPTY_PLAN: RoutePlan = { stops: [], legs: [] };

/** Start and finish within this distance count as a closed loop. */
export const LOOP_CLOSED_M = 40;
/** A second tap on top of the last stop is a slip, not a new stop. */
const SAME_STOP_M = 8;

/** Joins stops with straight lines. Used when "follow paths" is off. */
export const straightRouter: LegRouter = async (a, b) => ({
  coordinates: [a, b],
  routed: false,
});

function metres(a: LngLat, b: LngLat): number {
  return distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
}

function lineLength(line: LngLat[]): number {
  let n = 0;
  for (let i = 1; i < line.length; i++) n += metres(line[i - 1], line[i]);
  return n;
}

/** A leg must start and end exactly on its stops, whatever the router returned. */
function pinned(leg: PlanLeg, a: LngLat, b: LngLat): PlanLeg {
  const inner = leg.coordinates.length >= 2 ? leg.coordinates.slice(1, -1) : [];
  return {
    coordinates: [a, ...inner, b],
    routed: leg.routed,
    ...(leg.offPathM ? { offPathM: leg.offPathM } : {}),
  };
}

async function legBetween(a: LngLat, b: LngLat, router: LegRouter): Promise<PlanLeg> {
  try {
    return pinned(await router(a, b), a, b);
  } catch {
    return { coordinates: [a, b], routed: false };
  }
}

export async function addStop(
  plan: RoutePlan,
  stop: LngLat,
  router: LegRouter
): Promise<RoutePlan> {
  const last = plan.stops[plan.stops.length - 1];
  if (!last) return { stops: [stop], legs: [] };
  if (metres(last, stop) < SAME_STOP_M) return plan;
  const leg = await legBetween(last, stop, router);
  return { stops: [...plan.stops, stop], legs: [...plan.legs, leg] };
}

export async function moveStop(
  plan: RoutePlan,
  index: number,
  stop: LngLat,
  router: LegRouter
): Promise<RoutePlan> {
  if (index < 0 || index >= plan.stops.length) return plan;
  const stops = plan.stops.map((s, i) => (i === index ? stop : s));
  const legs = [...plan.legs];
  const before = index > 0 ? legBetween(stops[index - 1], stop, router) : null;
  const after = index < stops.length - 1 ? legBetween(stop, stops[index + 1], router) : null;
  const [legBefore, legAfter] = await Promise.all([before, after]);
  if (legBefore) legs[index - 1] = legBefore;
  if (legAfter) legs[index] = legAfter;
  return { stops, legs };
}

export async function removeStop(
  plan: RoutePlan,
  index: number,
  router: LegRouter
): Promise<RoutePlan> {
  const n = plan.stops.length;
  if (index < 0 || index >= n) return plan;
  if (n === 1) return EMPTY_PLAN;
  const stops = plan.stops.filter((_, i) => i !== index);
  if (index === 0) return { stops, legs: plan.legs.slice(1) };
  if (index === n - 1) return { stops, legs: plan.legs.slice(0, -1) };
  const bridge = await legBetween(plan.stops[index - 1], plan.stops[index + 1], router);
  return {
    stops,
    legs: [...plan.legs.slice(0, index - 1), bridge, ...plan.legs.slice(index + 1)],
  };
}

/** Undo: drop the last stop and the leg that led to it. No routing needed. */
export function removeLastStop(plan: RoutePlan): RoutePlan {
  if (plan.stops.length <= 1) return EMPTY_PLAN;
  return { stops: plan.stops.slice(0, -1), legs: plan.legs.slice(0, -1) };
}

export function reversePlan(plan: RoutePlan): RoutePlan {
  return {
    stops: [...plan.stops].reverse(),
    legs: [...plan.legs]
      .reverse()
      .map((leg) => ({ ...leg, coordinates: [...leg.coordinates].reverse() })),
  };
}

/** Return the same way: the route, then the route again backwards. */
export function outAndBackPlan(plan: RoutePlan): RoutePlan {
  if (plan.stops.length < 2 || isLoopClosed(plan)) return plan;
  const back = reversePlan(plan);
  return {
    stops: [...plan.stops, ...back.stops.slice(1)],
    legs: [...plan.legs, ...back.legs],
  };
}

export function isLoopClosed(plan: RoutePlan): boolean {
  if (plan.stops.length < 3) return false;
  return metres(plan.stops[0], plan.stops[plan.stops.length - 1]) <= LOOP_CLOSED_M;
}

/** Add a final leg back to the start, following paths where possible. */
export async function closeLoop(plan: RoutePlan, router: LegRouter): Promise<RoutePlan> {
  if (plan.stops.length < 2 || isLoopClosed(plan)) return plan;
  const start = plan.stops[0];
  const last = plan.stops[plan.stops.length - 1];
  const leg = await legBetween(last, start, router);
  return { stops: [...plan.stops, start], legs: [...plan.legs, leg] };
}

/** Recompute every leg, e.g. after switching "follow paths" on or off. */
export async function reroutePlan(plan: RoutePlan, router: LegRouter): Promise<RoutePlan> {
  if (plan.stops.length < 2) return plan;
  const legs = await Promise.all(
    plan.stops.slice(1).map((stop, i) => legBetween(plan.stops[i], stop, router))
  );
  return { stops: plan.stops, legs };
}

/** The whole route as one line, without doubling the point where legs meet. */
export function planCoordinates(plan: RoutePlan): LngLat[] {
  if (plan.stops.length === 0) return [];
  if (plan.legs.length === 0) return [plan.stops[0]];
  const out: LngLat[] = [];
  plan.legs.forEach((leg, i) => {
    const pts = i === 0 ? leg.coordinates : leg.coordinates.slice(1);
    for (const p of pts) out.push(p);
  });
  return out;
}

/**
 * Index into `planCoordinates` of each stop, so a stop pin can be matched to
 * its place on the drawn line.
 */
export function stopIndices(plan: RoutePlan): number[] {
  const out: number[] = [];
  let at = 0;
  plan.stops.forEach((_, i) => {
    if (i > 0) at += plan.legs[i - 1].coordinates.length - 1;
    out.push(at);
  });
  return out;
}

/**
 * Metres of the route drawn as straight lines because no path was found:
 * whole unrouted legs, plus the joins from a routed leg to an off-path stop.
 */
export function straightLegMetres(plan: RoutePlan): number {
  let n = 0;
  for (const leg of plan.legs) {
    if (!leg.routed) n += lineLength(leg.coordinates);
    else n += leg.offPathM ?? 0;
  }
  return n;
}

/**
 * Rebuild an editable plan from a saved or imported line. `controlPoints` are
 * the stops the route was planned with; without them, stops are spread along
 * the line so that moving one only redraws its neighbourhood.
 */
export function planFromTrack(
  coordinates: LngLat[],
  controlPoints?: LngLat[] | null
): RoutePlan {
  if (coordinates.length === 0) return EMPTY_PLAN;
  if (coordinates.length === 1) return { stops: [coordinates[0]], legs: [] };

  const last = coordinates.length - 1;
  let cuts: number[];
  if (controlPoints && controlPoints.length >= 2) {
    cuts = [0];
    let from = 0;
    for (let c = 1; c < controlPoints.length - 1; c++) {
      let best = -1;
      let bestD = Infinity;
      for (let i = from + 1; i < last; i++) {
        const d = metres(coordinates[i], controlPoints[c]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best > from) {
        cuts.push(best);
        from = best;
      }
    }
    cuts.push(last);
  } else {
    const total = lineLength(coordinates);
    const count = Math.max(2, Math.min(12, Math.round(total / 1500) + 1));
    cuts = [0];
    let walked = 0;
    let next = total / (count - 1);
    for (let i = 1; i < last; i++) {
      walked += metres(coordinates[i - 1], coordinates[i]);
      if (walked >= next && cuts.length < count - 1) {
        cuts.push(i);
        next += total / (count - 1);
      }
    }
    cuts.push(last);
  }

  const stops = cuts.map((i) => coordinates[i]);
  const legs: PlanLeg[] = [];
  for (let c = 1; c < cuts.length; c++) {
    legs.push({ coordinates: coordinates.slice(cuts[c - 1], cuts[c] + 1), routed: true });
  }
  return { stops, legs };
}
