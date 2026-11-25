/**
 * AllTrails-style GPX follow: snap to the line, cue heading-change turns,
 * and alert when you've left the planned track.
 */

import { bearingDeg, distanceM, toLocalPlane, type LatLng } from './bearing.ts';

export type GpxNavTargetKind = 'start' | 'turn' | 'continue' | 'arrive' | 'rejoin';

export type NavWaypointKind = 'start' | 'via' | 'turn' | 'finish';

/** User-facing stop on the route: Start, 1, 2, … Finish. */
export type NavWaypoint = {
  seq: number;
  vertexIndex: number;
  alongTrackM: number;
  at: LatLng;
  kind: NavWaypointKind;
  turnKind: TurnKind | null;
  /** "Start", "1", "2", "Finish". */
  label: string;
};

export type TurnKind =
  | 'slight_left'
  | 'left'
  | 'sharp_left'
  | 'slight_right'
  | 'right'
  | 'sharp_right'
  | 'uturn';

export type NavCuePhase =
  | 'start'
  | 'continue'
  | 'soon'
  | 'now'
  | 'arrive'
  | 'rejoin'
  | 'off_route';

export type RouteTurn = {
  vertexIndex: number;
  alongTrackM: number;
  deltaDeg: number;
  kind: TurnKind;
  at: LatLng;
};

export type NavCue = {
  phase: NavCuePhase;
  turnKind: TurnKind | null;
  /** Metres to the start, next turn, finish, or back to the line. */
  distanceM: number;
  label: string;
  /** Upcoming turn when the primary cue is still "Continue". */
  detail: string | null;
};

export type GpxNavSnapshot = {
  /** Nearest point on the track polyline. */
  nearest: LatLng;
  /** Metres from your position to that point (cross-track / off-course). */
  offCourseM: number;
  /** True bearing from you to the nearest point (deg clockwise from north). */
  bearingToTrailDeg: number;
  /** Bearing of the route ahead from the snap point. */
  alongTrackBearingDeg: number;
  /** Point the HUD arrow aims at (start, turn, or along-track). */
  target: LatLng;
  /** Why we picked that target. */
  targetKind: GpxNavTargetKind;
  /** Vertex index of the guidance target. */
  targetIndex: number;
  /** Straight-line metres to the guidance target. */
  targetDistanceM: number;
  /** Bearing from you to the guidance target. */
  guidanceBearingDeg: number;
  /** Index of the segment start vertex used for the nearest point. */
  segmentIndex: number;
  /** Metres still to go along the route from the nearest point to the end. */
  remainingM: number;
  /** Metres already covered along the route (from the start vertex). */
  alongTrackM: number;
  /** Whether cross-track error is within the accuracy-aware threshold. */
  onRoute: boolean;
  /** True once you've joined the line or progressed past the start. */
  started: boolean;
  /** ~50 m off the line after you've started — AllTrails wrong-turn. */
  wrongTurn: boolean;
  /** Next heading-change turn still ahead, if any. */
  nextTurn: RouteTurn | null;
  /** Next Start / 1 / 2 / Finish still ahead. */
  nextWaypoint: NavWaypoint | null;
  waypointCount: number;
  cue: NavCue;
};

export type NearestPointOptions = {
  /** Prefer searching near this segment (progress lock). */
  hintSegmentIndex?: number | null;
  /** Previous along-track metres — stops out-and-back hops to the return. */
  hintAlongTrackM?: number | null;
  /** How far forward/back (in segments) to search when a hint is set. */
  searchWindow?: number;
  /** GPS horizontal accuracy in metres — widens the on-route band. */
  gpsAccuracyM?: number | null;
  /** Sketch taps / course stops to number as 1, 2, … after the line is densified. */
  controlPoints?: [number, number][] | null;
};

/** Base on-route band when GPS accuracy is excellent / unknown. */
export const ON_ROUTE_M = 15;

/** AllTrails-style wrong-turn distance once you've started the route. */
export const WRONG_TURN_M = 50;

/** Don't hop backward along the line onto a parallel return. */
const SEARCH_LOOKBACK_M = 70;
/** Forward corridor once we've started — not the whole out-and-back. */
const SEARCH_LOOKAHEAD_M = 320;
/** If that corridor missed (cut a corner), widen along-track only. */
const WIDEN_LOOKAHEAD_M = 700;

/** Widen the on-route band when the fix itself is noisy (trees, gorge, etc.). */
export function onRouteThresholdM(gpsAccuracyM?: number | null): number {
  if (gpsAccuracyM == null || !Number.isFinite(gpsAccuracyM) || gpsAccuracyM <= 0) {
    return ON_ROUTE_M;
  }
  return Math.max(ON_ROUTE_M, Math.min(60, gpsAccuracyM * 1.5));
}

function segmentBearingDeg(coordinates: [number, number][], i: number): number {
  return bearingDeg(
    { lat: coordinates[i][1], lng: coordinates[i][0] },
    { lat: coordinates[i + 1][1], lng: coordinates[i + 1][0] }
  );
}

/** First segment that runs back the way we started (typical out-and-back return). */
function firstReverseSegment(coordinates: [number, number][], lastSeg: number): number {
  if (lastSeg < 1) return lastSeg + 1;
  const h0 = segmentBearingDeg(coordinates, 0);
  for (let i = 1; i <= lastSeg; i++) {
    if (Math.abs(signedBearingDelta(h0, segmentBearingDeg(coordinates, i))) >= 110) return i;
  }
  return lastSeg + 1;
}

export function isOnRoute(offCourseM: number, gpsAccuracyM?: number | null): boolean {
  return offCourseM <= onRouteThresholdM(gpsAccuracyM);
}

/**
 * Wrong-turn once you've joined the route. Walking to the start does not count.
 * Poor GPS raises the floor so a 40 m fix doesn't ping at 50 m of noise.
 */
export function isWrongTurn(
  offCourseM: number,
  started: boolean,
  gpsAccuracyM?: number | null
): boolean {
  if (!started) return false;
  const floor =
    gpsAccuracyM != null && Number.isFinite(gpsAccuracyM) && gpsAccuracyM > WRONG_TURN_M
      ? Math.min(80, gpsAccuracyM)
      : WRONG_TURN_M;
  return offCourseM >= floor;
}

/**
 * Find the closest point on a [lng, lat][] polyline to `from`.
 * With a segment hint, prefers forward progress so switchbacks don't teleport.
 */
export function nearestPointOnTrack(
  from: LatLng,
  coordinates: [number, number][],
  opts: NearestPointOptions = {}
): GpxNavSnapshot | null {
  if (coordinates.length < 2) return null;

  const lastSeg = coordinates.length - 2;
  const hint =
    opts.hintSegmentIndex != null && Number.isFinite(opts.hintSegmentIndex)
      ? Math.max(0, Math.min(lastSeg, Math.floor(opts.hintSegmentIndex)))
      : null;
  const alongVerts = vertexAlongM(coordinates);
  const hintAlong =
    opts.hintAlongTrackM != null && Number.isFinite(opts.hintAlongTrackM)
      ? Math.max(0, opts.hintAlongTrackM)
      : hint != null
        ? alongVerts[hint]
        : null;
  const outboundUntil = firstReverseSegment(coordinates, lastSeg);
  const early = hintAlong == null || hintAlong < 80;

  const pick = (maxAheadM: number | null, allowReverse: boolean) => {
    let bestScore = Infinity;
    let bestDist = Infinity;
    let bestAlong = -1;
    let bestPoint: LatLng = { lat: coordinates[0][1], lng: coordinates[0][0] };
    let bestSeg = 0;

    for (let i = 0; i <= lastSeg; i++) {
      if (early && !allowReverse && i >= outboundUntil) continue;

      const a: LatLng = { lng: coordinates[i][0], lat: coordinates[i][1] };
      const b: LatLng = { lng: coordinates[i + 1][0], lat: coordinates[i + 1][1] };
      const candidate = closestPointOnSegment(from, a, b);
      const d = distanceM(from, candidate);
      const candAlong = alongVerts[i] + distanceM(a, candidate);

      if (!early && hintAlong != null && maxAheadM != null) {
        if (candAlong < hintAlong - SEARCH_LOOKBACK_M) continue;
        if (candAlong > hintAlong + maxAheadM) continue;
      }

      let extra = 0;
      if (early && lastSeg >= 3) extra += (i / lastSeg) * 25;
      if (hint != null && hint - i > 1) extra += (hint - i) * 12;
      if (hint != null && i > hint + 1) {
        const hd = Math.abs(
          signedBearingDelta(segmentBearingDeg(coordinates, hint), segmentBearingDeg(coordinates, i))
        );
        if (hd >= 110) extra += 60;
      }
      const score = d + extra;
      const better =
        score < bestScore - 0.5 || (Math.abs(score - bestScore) <= 0.5 && candAlong > bestAlong);
      if (better) {
        bestScore = score;
        bestDist = d;
        bestAlong = candAlong;
        bestPoint = candidate;
        bestSeg = i;
      }
    }
    return { bestDist, bestPoint, bestSeg };
  };

  let picked = pick(SEARCH_LOOKAHEAD_M, false);
  const offThresh = onRouteThresholdM(opts.gpsAccuracyM) * 3;
  if (!Number.isFinite(picked.bestDist) || picked.bestDist > offThresh) {
    picked = pick(WIDEN_LOOKAHEAD_M, true);
  }

  const bestDist = picked.bestDist;
  const bestPoint = picked.bestPoint;
  const bestSeg = picked.bestSeg;

  const segEnd: LatLng = {
    lat: coordinates[bestSeg + 1][1],
    lng: coordinates[bestSeg + 1][0],
  };
  let along = bearingDeg(bestPoint, segEnd);
  // If we're essentially at the segment end, look one segment ahead.
  if (distanceM(bestPoint, segEnd) < 4 && bestSeg + 2 < coordinates.length) {
    along = bearingDeg(bestPoint, {
      lat: coordinates[bestSeg + 2][1],
      lng: coordinates[bestSeg + 2][0],
    });
  }

  const rejoin = bearingDeg(from, bestPoint);
  const onRoute = isOnRoute(bestDist, opts.gpsAccuracyM);
  const remainingM = remainingDistanceAlongTrack(coordinates, bestPoint, bestSeg);
  const startPt: LatLng = { lat: coordinates[0][1], lng: coordinates[0][0] };
  const finishPt: LatLng = {
    lat: coordinates[coordinates.length - 1][1],
    lng: coordinates[coordinates.length - 1][0],
  };
  const totalM = remainingDistanceAlongTrack(coordinates, startPt, 0);
  const alongTrackM = Math.max(0, totalM - remainingM);
  const arriving = isArriving(alongTrackM, remainingM, totalM, startPt, finishPt);
  // On the line counts as started, except a false snap to a loop's finish.
  const started = alongTrackM > STARTED_ALONG_M || (onRoute && !arriving);
  const wrongTurn = isWrongTurn(bestDist, started, opts.gpsAccuracyM);
  const turns = turnsFor(coordinates);
  const next = nextTurnAhead(turns, alongTrackM);
  const waypoints = waypointsFor(coordinates, opts.controlPoints);
  const nextWp = nextNavWaypoint(waypoints, alongTrackM, started && onRoute);

  const { target, index: targetIndex, kind: targetKind } = guidanceTarget(
    coordinates,
    bestPoint,
    bestSeg,
    started,
    onRoute,
    arriving,
    alongTrackM,
    next,
    nextWp
  );

  const cue = buildNavCue({
    started,
    onRoute,
    wrongTurn,
    arriving,
    offCourseM: bestDist,
    remainingM,
    alongTrackM,
    startDistanceM: distanceM(from, startPt),
    nextTurn: next,
    nextWaypoint: nextWp,
  });

  return {
    nearest: bestPoint,
    offCourseM: bestDist,
    bearingToTrailDeg: rejoin,
    alongTrackBearingDeg: along,
    target,
    targetKind,
    targetIndex,
    targetDistanceM: distanceM(from, target),
    guidanceBearingDeg: bearingDeg(from, target),
    segmentIndex: bestSeg,
    remainingM,
    alongTrackM,
    onRoute,
    started,
    wrongTurn,
    nextTurn: next,
    nextWaypoint: nextWp,
    waypointCount: waypoints.filter((w) => w.kind === 'via' || w.kind === 'turn').length,
    cue,
  };
}

/** Along-track metres before we treat the walk as started. */
const STARTED_ALONG_M = 80;
/** Start and finish this close = a loop; don't treat the join as "arrived". */
const LOOP_CLOSE_M = 120;
/** Skip vertices closer than this so the arrow doesn't spin on the point underfoot. */
const LOOKAHEAD_M = 70;
/** Aim at the turn vertex once you're this close; otherwise stay along-track. */
const AIM_AT_TURN_M = 250;
/** Incoming/outgoing legs shorter than this are noise, not a turn. */
const MIN_LEG_M = 18;
/** Heading change below this is "continue". Hiking forks are often ~25–40°. */
const TURN_DEG = 25;
/** Don't fire two turn cues on the same dogleg. */
const MIN_TURN_SPACING_M = 45;
/** "Left now" inside this distance. */
const NOW_M = 40;
/** "In 80 m, left" inside this distance. */
const SOON_M = 150;
/** Still name the turn as the primary cue out to this. */
const FAR_CUE_M = 800;
/**
 * Hysteresis past a vertex. Used AFTER you reach it — never to skip a stop
 * that is still ahead (that made turn-by-turn jump to waypoint 2 early).
 */
const PASSED_TURN_M = 12;
/** Sparse sketches: every tap is a numbered waypoint. */
const SPARSE_VERTEX_LIMIT = 16;
/** On dense GPX, drop an extra via about this often when there's no turn. */
const VIA_SPACING_M = 350;
/** Don't stack a via on top of start / a turn / finish. */
const VIA_MERGE_M = 80;

function isArriving(
  alongTrackM: number,
  remainingM: number,
  totalM: number,
  start: LatLng,
  finish: LatLng
): boolean {
  if (remainingM >= 30) return false;
  if (alongTrackM < STARTED_ALONG_M) return false;
  const loopClose = distanceM(start, finish) < LOOP_CLOSE_M;
  if (loopClose && alongTrackM < Math.max(STARTED_ALONG_M, totalM * 0.6)) {
    return false;
  }
  return true;
}

function guidanceTarget(
  coordinates: [number, number][],
  nearest: LatLng,
  segmentIndex: number,
  started: boolean,
  onRoute: boolean,
  arriving: boolean,
  alongTrackM: number,
  nextTurn: RouteTurn | null,
  nextWaypoint: NavWaypoint | null
): { target: LatLng; index: number; kind: GpxNavTargetKind } {
  const last = coordinates.length - 1;
  const start: LatLng = { lat: coordinates[0][1], lng: coordinates[0][0] };
  if (!started) {
    return { target: start, index: 0, kind: 'start' };
  }
  if (!onRoute) {
    return { target: nearest, index: segmentIndex, kind: 'rejoin' };
  }
  if (arriving) {
    return {
      target: { lat: coordinates[last][1], lng: coordinates[last][0] },
      index: last,
      kind: 'arrive',
    };
  }
  if (nextTurn) {
    const distToTurn = nextTurn.alongTrackM - alongTrackM;
    if (distToTurn <= AIM_AT_TURN_M && distToTurn > -PASSED_TURN_M) {
      return { target: nextTurn.at, index: nextTurn.vertexIndex, kind: 'turn' };
    }
  }
  if (nextWaypoint) {
    const dist = nextWaypoint.alongTrackM - alongTrackM;
    const kind: GpxNavTargetKind =
      nextWaypoint.kind === 'finish'
        ? dist < 40
          ? 'arrive'
          : 'continue'
        : nextWaypoint.kind === 'start'
          ? 'start'
          : nextWaypoint.turnKind
            ? 'turn'
            : 'continue';
    return { target: nextWaypoint.at, index: nextWaypoint.vertexIndex, kind };
  }
  const next = pointAlongTrack(coordinates, nearest, segmentIndex, LOOKAHEAD_M);
  return { target: next.target, index: next.index, kind: 'continue' };
}

/**
 * Heading-change turns on a GPX line. Short legs are skipped so a dense
 * recording doesn't cue every GPS wiggle.
 */
const turnsCache = new WeakMap<[number, number][], RouteTurn[]>();
const waypointsCache = new WeakMap<[number, number][], NavWaypoint[]>();

function turnsFor(coordinates: [number, number][]): RouteTurn[] {
  const cached = turnsCache.get(coordinates);
  if (cached) return cached;
  const turns = extractRouteTurns(coordinates);
  turnsCache.set(coordinates, turns);
  return turns;
}

function waypointsFor(
  coordinates: [number, number][],
  controlPoints?: [number, number][] | null
): NavWaypoint[] {
  if (controlPoints && controlPoints.length >= 2) {
    return extractNavWaypoints(coordinates, controlPoints);
  }
  const cached = waypointsCache.get(coordinates);
  if (cached) return cached;
  const waypoints = extractNavWaypoints(coordinates);
  waypointsCache.set(coordinates, waypoints);
  return waypoints;
}

/**
 * Start, numbered vias, heading-change turns, Finish.
 * Sketched routes (few taps) keep every vertex; dense GPX uses turns + spacing.
 * Pass `controlPoints` (the original taps) so a snapped dense line still
 * numbers the user's stops instead of every 350 m wiggle.
 */
export function extractNavWaypoints(
  coordinates: [number, number][],
  controlPoints?: [number, number][] | null
): NavWaypoint[] {
  if (coordinates.length < 2) return [];

  const along = vertexAlongM(coordinates);
  const last = coordinates.length - 1;
  const turns = extractRouteTurns(coordinates);
  const turnAt = new Map(turns.map((t) => [t.vertexIndex, t]));

  type Raw = {
    vertexIndex: number;
    kind: NavWaypointKind;
    turnKind: TurnKind | null;
    alongM?: number;
    at?: LatLng;
  };
  const raw: Raw[] = [{ vertexIndex: 0, kind: 'start', turnKind: null }];

  if (controlPoints && controlPoints.length >= 2) {
    let minAlong = -Infinity;
    for (const cp of controlPoints) {
      if (!Number.isFinite(cp[0]) || !Number.isFinite(cp[1])) continue;
      const hit = projectOntoTrack(coordinates, along, cp);
      if (hit.alongTrackM < minAlong + 8) continue;
      minAlong = hit.alongTrackM;
      if (hit.alongTrackM < VIA_MERGE_M) continue;
      if (along[last] - hit.alongTrackM < VIA_MERGE_M) continue;
      const nearby = turns.find((t) => Math.abs(t.alongTrackM - hit.alongTrackM) < VIA_MERGE_M);
      raw.push({
        vertexIndex: hit.vertexIndex,
        kind: nearby ? 'turn' : 'via',
        turnKind: nearby?.kind ?? null,
        alongM: hit.alongTrackM,
        at: hit.at,
      });
    }
  } else if (coordinates.length <= SPARSE_VERTEX_LIMIT) {
    for (let i = 1; i < last; i++) {
      const t = turnAt.get(i);
      raw.push({
        vertexIndex: i,
        kind: t ? 'turn' : 'via',
        turnKind: t?.kind ?? null,
      });
    }
  } else {
    const extras: {
      vertexIndex: number;
      alongM: number;
      kind: NavWaypointKind;
      turnKind: TurnKind | null;
    }[] = turns.map((t) => ({
      vertexIndex: t.vertexIndex,
      alongM: t.alongTrackM,
      kind: 'turn' as const,
      turnKind: t.kind,
    }));
    let nextVia = VIA_SPACING_M;
    for (let i = 1; i < last; i++) {
      if (along[i] < nextVia) continue;
      extras.push({
        vertexIndex: i,
        alongM: along[i],
        kind: 'via',
        turnKind: null,
      });
      nextVia = along[i] + VIA_SPACING_M;
    }
    extras.sort((a, b) => a.alongM - b.alongM || a.vertexIndex - b.vertexIndex);
    const merged: typeof extras = [];
    for (const e of extras) {
      if (e.alongM < VIA_MERGE_M) continue;
      if (along[last] - e.alongM < VIA_MERGE_M) continue;
      const prev = merged[merged.length - 1];
      if (prev && e.alongM - prev.alongM < VIA_MERGE_M) {
        if (e.kind === 'turn' && prev.kind !== 'turn') merged[merged.length - 1] = e;
        continue;
      }
      merged.push(e);
    }
    for (const e of merged) {
      raw.push({ vertexIndex: e.vertexIndex, kind: e.kind, turnKind: e.turnKind });
    }
  }

  raw.push({ vertexIndex: last, kind: 'finish', turnKind: null });

  return raw.map((w, seq) => ({
    seq,
    vertexIndex: w.vertexIndex,
    alongTrackM: w.alongM ?? along[w.vertexIndex],
    at: w.at ?? { lat: coordinates[w.vertexIndex][1], lng: coordinates[w.vertexIndex][0] },
    kind: w.kind,
    turnKind: w.turnKind,
    label: w.kind === 'start' ? 'Start' : w.kind === 'finish' ? 'Finish' : String(seq),
  }));
}

function projectOntoTrack(
  coordinates: [number, number][],
  along: number[],
  pt: [number, number]
): { alongTrackM: number; vertexIndex: number; at: LatLng } {
  const from: LatLng = { lat: pt[1], lng: pt[0] };
  let bestDist = Infinity;
  let bestAlong = 0;
  let bestVertex = 0;
  let bestAt: LatLng = { lat: coordinates[0][1], lng: coordinates[0][0] };
  for (let i = 0; i < coordinates.length - 1; i++) {
    const a: LatLng = { lng: coordinates[i][0], lat: coordinates[i][1] };
    const b: LatLng = { lng: coordinates[i + 1][0], lat: coordinates[i + 1][1] };
    const c = closestPointOnSegment(from, a, b);
    const d = distanceM(from, c);
    const alongM = along[i] + distanceM(a, c);
    if (d < bestDist - 0.5 || (Math.abs(d - bestDist) <= 0.5 && alongM > bestAlong)) {
      bestDist = d;
      bestAlong = alongM;
      bestAt = c;
      bestVertex = distanceM(c, b) < distanceM(c, a) ? i + 1 : i;
    }
  }
  return { alongTrackM: bestAlong, vertexIndex: bestVertex, at: bestAt };
}

/** Next waypoint still ahead. Once on-route, skip Start so we aim at 1. */
export function nextNavWaypoint(
  waypoints: NavWaypoint[],
  alongTrackM: number,
  onRoutePastStart: boolean
): NavWaypoint | null {
  if (!waypoints.length) return null;
  for (const wp of waypoints) {
    if (wp.kind === 'start' && (onRoutePastStart || alongTrackM >= 12)) continue;
    // Keep the current stop until a few metres past it — never skip while
    // it's still ahead (PASSED_TURN_M used to be added, which jumped early).
    if (wp.alongTrackM > alongTrackM - PASSED_TURN_M) return wp;
  }
  return waypoints[waypoints.length - 1] ?? null;
}

export function extractRouteTurns(coordinates: [number, number][]): RouteTurn[] {
  if (coordinates.length < 3) return [];

  const along = vertexAlongM(coordinates);
  const last = coordinates.length - 1;
  const total = along[last];
  const turns: RouteTurn[] = [];

  for (let i = 1; i < last; i++) {
    if (along[i] < MIN_LEG_M || total - along[i] < MIN_LEG_M) continue;

    const back = vertexAtLeastMBack(along, i, MIN_LEG_M);
    const fwd = vertexAtLeastMAhead(along, i, last, MIN_LEG_M);
    if (back == null || fwd == null) continue;

    const here: LatLng = { lat: coordinates[i][1], lng: coordinates[i][0] };
    const prev: LatLng = { lat: coordinates[back][1], lng: coordinates[back][0] };
    const next: LatLng = { lat: coordinates[fwd][1], lng: coordinates[fwd][0] };
    const delta = signedBearingDelta(bearingDeg(prev, here), bearingDeg(here, next));
    const kind = classifyTurn(delta);
    if (!kind) continue;

    const prevTurn = turns[turns.length - 1];
    if (prevTurn && along[i] - prevTurn.alongTrackM < MIN_TURN_SPACING_M) {
      if (Math.abs(delta) > Math.abs(prevTurn.deltaDeg)) {
        turns[turns.length - 1] = {
          vertexIndex: i,
          alongTrackM: along[i],
          deltaDeg: delta,
          kind,
          at: here,
        };
      }
      continue;
    }

    turns.push({
      vertexIndex: i,
      alongTrackM: along[i],
      deltaDeg: delta,
      kind,
      at: here,
    });
  }

  return turns;
}

export function nextTurnAhead(turns: RouteTurn[], alongTrackM: number): RouteTurn | null {
  for (const turn of turns) {
    if (turn.alongTrackM > alongTrackM) return turn;
  }
  return null;
}

export function classifyTurn(deltaDeg: number): TurnKind | null {
  const a = Math.abs(deltaDeg);
  if (a < TURN_DEG) return null;
  const left = deltaDeg < 0;
  if (a >= 170) return 'uturn';
  if (a >= 125) return left ? 'sharp_left' : 'sharp_right';
  if (a >= 50) return left ? 'left' : 'right';
  return left ? 'slight_left' : 'slight_right';
}

/** Signed heading change, −180…180. Negative is left. */
export function signedBearingDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function vertexAlongM(coordinates: [number, number][]): number[] {
  const along = [0];
  for (let i = 1; i < coordinates.length; i++) {
    along.push(
      along[i - 1] +
        distanceM(
          { lat: coordinates[i - 1][1], lng: coordinates[i - 1][0] },
          { lat: coordinates[i][1], lng: coordinates[i][0] }
        )
    );
  }
  return along;
}

function vertexAtLeastMBack(along: number[], i: number, minM: number): number | null {
  for (let j = i - 1; j >= 0; j--) {
    if (along[i] - along[j] >= minM) return j;
  }
  return null;
}

function vertexAtLeastMAhead(
  along: number[],
  i: number,
  last: number,
  minM: number
): number | null {
  for (let j = i + 1; j <= last; j++) {
    if (along[j] - along[i] >= minM) return j;
  }
  return null;
}

function turnVerb(kind: TurnKind): string {
  switch (kind) {
    case 'slight_left':
      return 'bear left';
    case 'left':
      return 'left';
    case 'sharp_left':
      return 'sharp left';
    case 'slight_right':
      return 'bear right';
    case 'right':
      return 'right';
    case 'sharp_right':
      return 'sharp right';
    case 'uturn':
      return 'turn around';
  }
}

function capFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "80 m" / "1.2 km" — AllTrails-style spacing. */
export function formatCueDistance(m: number): string {
  if (!Number.isFinite(m) || m < 0) return '0 m';
  if (m < 10) return `${Math.round(m)} m`;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

/** Komoot-style split: huge distance + short action name. */
export type CueBanner = {
  distanceLabel: string;
  actionLabel: string;
};

function cueToward(cue: NavCue): string | null {
  if (cue.detail) {
    const then = cue.detail.match(/^Then\s+(.+)$/i);
    if (then) return then[1];
    const rejoin = cue.detail.match(/^Rejoin toward\s+(.+)$/i);
    if (rejoin) return rejoin[1];
    if (/^(Start|Finish|\d+)$/i.test(cue.detail.trim())) return cue.detail.trim();
  }
  const head = cue.label.match(/^Head to\s+(\S+)/i);
  if (head) return head[1];
  return null;
}

function turnTowardLabel(kind: TurnKind, toward: string | null): string {
  const turn = capFirst(turnVerb(kind));
  if (!toward) return turn;
  if (/^finish$/i.test(toward)) return `${turn} · Finish`;
  return `${turn} toward ${toward}`;
}

export function cueBanner(cue: NavCue): CueBanner {
  const dist = formatCueDistance(cue.distanceM);
  const toward = cueToward(cue);

  if (cue.phase === 'off_route') {
    return { distanceLabel: dist, actionLabel: 'Off route' };
  }
  if (cue.phase === 'rejoin') {
    return {
      distanceLabel: dist,
      actionLabel: toward ? `Rejoin toward ${toward}` : 'Off route',
    };
  }
  if (cue.phase === 'start') {
    return {
      distanceLabel: dist,
      actionLabel: toward && toward !== 'Start' ? `Walk to start · then ${toward}` : 'Walk to start',
    };
  }
  if (cue.phase === 'arrive') {
    return { distanceLabel: dist, actionLabel: 'Finish' };
  }
  if (cue.turnKind && (cue.phase === 'now' || cue.phase === 'soon')) {
    return {
      distanceLabel: cue.phase === 'now' ? 'Now' : `In ${dist}`,
      actionLabel: turnTowardLabel(cue.turnKind, toward),
    };
  }
  const name = cue.label
    .replace(/^Head to\s+/i, '')
    .replace(/\s*·\s*.*$/, '')
    .replace(/^Finish in\s+/i, 'Finish');
  if (name && name !== 'Continue') {
    return {
      distanceLabel: `In ${dist}`,
      actionLabel: /^finish$/i.test(name) ? 'Finish' : `Head to ${name}`,
    };
  }
  return {
    distanceLabel: `In ${dist}`,
    actionLabel: toward ? `Head to ${toward}` : 'Continue',
  };
}

function buildNavCue(args: {
  started: boolean;
  onRoute: boolean;
  wrongTurn: boolean;
  arriving: boolean;
  offCourseM: number;
  remainingM: number;
  alongTrackM: number;
  startDistanceM: number;
  nextTurn: RouteTurn | null;
  nextWaypoint: NavWaypoint | null;
}): NavCue {
  const {
    started,
    onRoute,
    wrongTurn,
    arriving,
    offCourseM,
    remainingM,
    alongTrackM,
    startDistanceM,
    nextTurn,
    nextWaypoint,
  } = args;

  if (!started) {
    return {
      phase: 'start',
      turnKind: null,
      distanceM: startDistanceM,
      label: `Walk to start · ${formatCueDistance(startDistanceM)}`,
      detail: nextWaypoint && nextWaypoint.kind !== 'start' ? `Then ${nextWaypoint.label}` : null,
    };
  }

  if (wrongTurn) {
    return {
      phase: 'off_route',
      turnKind: null,
      distanceM: offCourseM,
      label: `Off route · ${formatCueDistance(offCourseM)}`,
      detail: 'Head back to the line',
    };
  }

  if (!onRoute) {
    return {
      phase: 'rejoin',
      turnKind: null,
      distanceM: offCourseM,
      label: `${formatCueDistance(offCourseM)} off course`,
      detail: nextWaypoint ? `Rejoin toward ${nextWaypoint.label}` : null,
    };
  }

  if (arriving) {
    return {
      phase: 'arrive',
      turnKind: null,
      distanceM: remainingM,
      label: 'Finish',
      detail: null,
    };
  }

  const wpDist = nextWaypoint ? Math.max(0, nextWaypoint.alongTrackM - alongTrackM) : remainingM;
  const turn = nextTurn;
  const turnDist = turn ? turn.alongTrackM - alongTrackM : Infinity;
  const useTurn = turn != null && turnDist <= FAR_CUE_M && turnDist > -PASSED_TURN_M;

  if (useTurn && turn) {
    const dist = turnDist;
    const verb = turnVerb(turn.kind);
    const wpHint = nextWaypoint ? nextWaypoint.label : null;
    if (dist <= NOW_M) {
      return {
        phase: 'now',
        turnKind: turn.kind,
        distanceM: dist,
        label: `${capFirst(verb)} now`,
        detail: wpHint,
      };
    }
    if (dist <= SOON_M) {
      return {
        phase: 'soon',
        turnKind: turn.kind,
        distanceM: dist,
        label: `In ${formatCueDistance(dist)}, ${verb}`,
        detail: wpHint,
      };
    }
    return {
      phase: 'soon',
      turnKind: turn.kind,
      distanceM: dist,
      label: `${capFirst(verb)} in ${formatCueDistance(dist)}`,
      detail: wpHint,
    };
  }

  if (nextWaypoint) {
    const name = nextWaypoint.label;
    if (nextWaypoint.kind === 'finish') {
      return {
        phase: remainingM < 80 ? 'arrive' : 'continue',
        turnKind: null,
        distanceM: wpDist,
        label: `Finish in ${formatCueDistance(wpDist)}`,
        detail: null,
      };
    }
    return {
      phase: 'continue',
      turnKind: nextWaypoint.turnKind,
      distanceM: wpDist,
      label: `Head to ${name} · ${formatCueDistance(wpDist)}`,
      detail: turn && turnDist < Infinity ? `${capFirst(turnVerb(turn.kind))} in ${formatCueDistance(turnDist)}` : null,
    };
  }

  return {
    phase: remainingM < 80 ? 'arrive' : 'continue',
    turnKind: null,
    distanceM: remainingM,
    label: remainingM < 80 ? `Finish in ${formatCueDistance(remainingM)}` : 'Continue',
    detail: null,
  };
}

/**
 * First vertex at least `minAheadM` along the route from `nearest`.
 */
export function nextWaypointAhead(
  coordinates: [number, number][],
  nearest: LatLng,
  segmentIndex: number,
  minAheadM = LOOKAHEAD_M
): { target: LatLng; index: number } {
  const last = coordinates.length - 1;
  const seg = Math.max(0, Math.min(segmentIndex, coordinates.length - 2));
  let acc = 0;
  let prev = nearest;
  for (let i = seg + 1; i <= last; i++) {
    const pt: LatLng = { lat: coordinates[i][1], lng: coordinates[i][0] };
    acc += distanceM(prev, pt);
    if (acc >= minAheadM || i === last) {
      return { target: pt, index: i };
    }
    prev = pt;
  }
  return { target: { lat: coordinates[last][1], lng: coordinates[last][0] }, index: last };
}

/** Interpolated point `aheadM` along the polyline from `nearest`. */
export function pointAlongTrack(
  coordinates: [number, number][],
  nearest: LatLng,
  segmentIndex: number,
  aheadM: number
): { target: LatLng; index: number } {
  const last = coordinates.length - 1;
  const seg = Math.max(0, Math.min(segmentIndex, coordinates.length - 2));
  let acc = 0;
  let prev = nearest;
  for (let i = seg + 1; i <= last; i++) {
    const pt: LatLng = { lat: coordinates[i][1], lng: coordinates[i][0] };
    const d = distanceM(prev, pt);
    if (acc + d >= aheadM && d > 0.5) {
      const t = (aheadM - acc) / d;
      return {
        target: {
          lat: prev.lat + (pt.lat - prev.lat) * t,
          lng: prev.lng + (pt.lng - prev.lng) * t,
        },
        index: i,
      };
    }
    acc += d;
    prev = pt;
    if (i === last) {
      return { target: pt, index: last };
    }
  }
  return { target: { lat: coordinates[last][1], lng: coordinates[last][0] }, index: last };
}

/** Path length from `nearest` on `segmentIndex` to the end of the polyline. */
export function remainingDistanceAlongTrack(
  coordinates: [number, number][],
  nearest: LatLng,
  segmentIndex: number
): number {
  if (coordinates.length < 2) return 0;
  const seg = Math.max(0, Math.min(segmentIndex, coordinates.length - 2));
  let rem = 0;
  const segEnd: LatLng = {
    lat: coordinates[seg + 1][1],
    lng: coordinates[seg + 1][0],
  };
  rem += distanceM(nearest, segEnd);
  for (let i = seg + 1; i < coordinates.length - 1; i++) {
    rem += distanceM(
      { lat: coordinates[i][1], lng: coordinates[i][0] },
      { lat: coordinates[i + 1][1], lng: coordinates[i + 1][0] }
    );
  }
  return rem;
}

/**
 * Closest point on segment A→B to P, using a local east/north plane.
 */
export function closestPointOnSegment(p: LatLng, a: LatLng, b: LatLng): LatLng {
  const pa = toLocalPlane(a, p);
  const ba = toLocalPlane(a, b);
  const len2 = ba.east * ba.east + ba.north * ba.north;
  if (len2 < 1e-6) return a;

  let t = (pa.east * ba.east + pa.north * ba.north) / len2;
  t = Math.max(0, Math.min(1, t));

  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
}

/**
 * Bearing to trail relative to the way you're facing (0 = straight ahead).
 */
export function relativeBearingDeg(toTrailDeg: number, deviceHeadingDeg: number): number {
  return ((toTrailDeg - deviceHeadingDeg) % 360 + 360) % 360;
}
