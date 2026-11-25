/**
 * Sketch-shape tools for the route planner: reverse, out-and-back, close loop.
 */

import { distanceM } from './bearing.ts';
import { simplifyPolyline } from './gpx.ts';
import {
  SNAP_EDIT_EPSILON_M,
  SNAP_EDIT_MAX,
  matchWalkingRoute,
  type LngLat,
} from './mapMatch.ts';

/** Treat start and finish as already joined. */
export const PLAN_LOOP_CLOSE_M = 80;

export type PlanSketch = {
  coordinates: LngLat[];
  elevations?: (number | null)[] | null;
  controlPoints?: LngLat[] | null;
};

function clonePt(p: LngLat): LngLat {
  return [p[0], p[1]];
}

function cloneLine(line: LngLat[]): LngLat[] {
  return line.map(clonePt);
}

function near(a: LngLat, b: LngLat, maxM: number): boolean {
  return distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) <= maxM;
}

export function planLoopGapM(coords: LngLat[]): number {
  if (coords.length < 2) return Number.POSITIVE_INFINITY;
  const a = coords[0];
  const b = coords[coords.length - 1];
  return distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
}

export function isPlanLoopClosed(coords: LngLat[], maxM = PLAN_LOOP_CLOSE_M): boolean {
  return planLoopGapM(coords) <= maxM;
}

function capSketch(sketch: PlanSketch): PlanSketch {
  if (sketch.coordinates.length <= SNAP_EDIT_MAX) return sketch;
  return {
    coordinates: simplifyPolyline(sketch.coordinates, {
      epsilonM: SNAP_EDIT_EPSILON_M,
      maxPoints: SNAP_EDIT_MAX,
    }),
    elevations: null,
    controlPoints: sketch.controlPoints ?? null,
  };
}

/** Flip start and finish. */
export function reversePlanSketch(sketch: PlanSketch): PlanSketch {
  const coordinates = cloneLine(sketch.coordinates).reverse();
  const elevations =
    sketch.elevations && sketch.elevations.length === sketch.coordinates.length
      ? sketch.elevations.slice().reverse()
      : null;
  const controlPoints =
    sketch.controlPoints && sketch.controlPoints.length >= 2
      ? cloneLine(sketch.controlPoints).reverse()
      : null;
  return { coordinates, elevations, controlPoints };
}

/** Out-and-back: walk the line, then return the same way. */
export function doubleBackPlanSketch(sketch: PlanSketch): PlanSketch {
  const coords = sketch.coordinates;
  if (coords.length < 2) return sketch;
  const outbound = cloneLine(coords);
  const back = outbound.slice(0, -1).reverse();
  const coordinates = [...outbound, ...back];
  const elevations =
    sketch.elevations && sketch.elevations.length === coords.length
      ? [...sketch.elevations, ...sketch.elevations.slice(0, -1).reverse()]
      : null;
  const stops = sketch.controlPoints;
  const controlPoints =
    stops && stops.length >= 2
      ? [...cloneLine(stops), ...cloneLine(stops.slice(0, -1)).reverse()]
      : null;
  return capSketch({ coordinates, elevations, controlPoints });
}

/** Straight close when routing can't find a return path. */
export function appendClosingStraight(sketch: PlanSketch): PlanSketch {
  const coords = sketch.coordinates;
  if (coords.length < 2 || isPlanLoopClosed(coords)) return sketch;
  const start = clonePt(coords[0]);
  const coordinates = [...cloneLine(coords), start];
  const elevations =
    sketch.elevations && sketch.elevations.length === coords.length
      ? [...sketch.elevations, sketch.elevations[0] ?? null]
      : null;
  const stops = sketch.controlPoints;
  const controlPoints =
    stops && stops.length >= 2 ? [...cloneLine(stops), clonePt(stops[0])] : null;
  return { coordinates, elevations, controlPoints };
}

/**
 * Close the loop: snap a return from finish to start, or a straight join
 * if nothing nearby matches.
 */
export async function closeLoopPlanSketch(sketch: PlanSketch): Promise<PlanSketch> {
  const coords = sketch.coordinates;
  if (coords.length < 2 || isPlanLoopClosed(coords)) return sketch;
  const start = coords[0];
  const end = coords[coords.length - 1];
  const matched = await matchWalkingRoute([end, start], { allowDetour: true });
  if (!matched || matched.coordinates.length < 2) {
    return appendClosingStraight(sketch);
  }

  let ret = cloneLine(matched.coordinates);
  if (near(ret[0], end, 8)) ret = ret.slice(1);
  if (ret.length === 0 || !near(ret[ret.length - 1], start, 8)) {
    ret = [...ret, clonePt(start)];
  }
  const stops = sketch.controlPoints;
  const controlPoints =
    stops && stops.length >= 2 ? [...cloneLine(stops), clonePt(stops[0])] : null;
  return capSketch({
    coordinates: [...cloneLine(coords), ...ret],
    elevations: null,
    controlPoints,
  });
}
