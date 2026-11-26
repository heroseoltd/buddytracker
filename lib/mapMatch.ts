/**
 * Snap sketched waypoints onto nearby footpaths, tracks and roads.
 *
 * Mapbox Outdoors *draws* public footpaths that the walking router often
 * ignores (it prefers roads). We:
 *   1. Snap each tap onto the nearest path-like vector feature (Tilequery)
 *   2. Ask walking + cycling matching, and walking directions
 *   3. Keep the result closest to the original taps — reject a "match" that
 *      jumped onto a road tens of metres away
 *   4. If routing still prefers a road, follow the Tilequery path geometry
 */

import { distanceM } from './bearing.ts';
import { simplifyPolyline } from './gpx.ts';

export type LngLat = [number, number];

export type MapMatchResult = {
  coordinates: LngLat[];
  /** Confidence 0–1 from Mapbox (higher = better match). */
  confidence: number | null;
  /** Vertex count before we thinned for editing. */
  rawPointCount: number;
};

/** Editable points after snap — denser than a sketch, not a vertex per metre. */
export const SNAP_EDIT_MAX = 96;
export const SNAP_EDIT_EPSILON_M = 8;
/**
 * Max ground distance a tap may jump onto a path. Screen queries at low zoom
 * otherwise pick a line kilometres away. Beyond this, leave the tap as-is.
 */
export const SNAP_MAX_M = 50;
/** Matching radius after we've already snapped onto a visible path. */
const MATCH_RADIUS_M = 15;
/** How far Tilequery may look for a dashed footpath under a fat-finger tap. */
const TILEQUERY_RADIUS_M = SNAP_MAX_M;
/** A tap may sit this far off a path line and still follow it. */
const FOLLOW_MAX_OFF_M = 40;
/** Drop a routed match that drifted this far from the taps (likely a road). */
const REJECT_MEAN_ERROR_M = 32;
/**
 * Path-follow / Map Matching may wiggle, but not take the long way around a
 * loop. Reject when along-track is much longer than the taps.
 */
const MATCH_MAX_RATIO = 2.2;
const MATCH_SLACK_M = 80;
/** Ignore a second tap that landed on the previous pin. */
const MIN_WAYPOINT_SPACING_M = 8;

type TilePath = {
  id: string;
  /** Where the tap lands on this path. */
  coord: LngLat;
  /**
   * The path's own geometry, when the source gives one. Tilequery does not: it
   * returns only the closest point on each feature, so this is null for it and
   * only rendered-map queries can be followed along.
   */
  line: LngLat[] | null;
  className: string;
  typeName: string;
  distanceM: number;
};

type LineHit = {
  coord: LngLat;
  distM: number;
  index: number;
  t: number;
};

/**
 * Match walking geometry. Input/output are [lng, lat].
 * Returns null when offline, unconfigured, or nothing usable came back.
 */
export async function matchWalkingRoute(
  waypoints: LngLat[],
  opts?: { allowDetour?: boolean }
): Promise<MapMatchResult | null> {
  const { getMapboxToken } = await import('./mapbox.ts');
  const token = getMapboxToken();
  if (!token || waypoints.length < 2) return null;

  const taps = thinWaypoints(waypoints, 100);
  const snapped = await snapTapsToFootpaths(taps, token);
  const routeFrom = snapped?.coords ?? taps;
  const allowDetour = opts?.allowDetour === true;
  const usable = (line: LngLat[]) =>
    allowDetour
      ? meanDistanceToLine(taps, line) <= REJECT_MEAN_ERROR_M
      : routeFollowsTaps(taps, line);

  const candidates = (
    await Promise.all([
      mapboxMatch(routeFrom, token, 'walking'),
      mapboxMatch(routeFrom, token, 'walking', { ignoreAccess: true }),
      mapboxMatch(routeFrom, token, 'cycling'),
      mapboxDirections(routeFrom, token, 'walking'),
    ])
  ).filter((c): c is MapMatchResult => c != null);

  const scored = candidates
    .map((c) => ({ ...c, errorM: meanDistanceToLine(taps, c.coordinates) }))
    .filter((c) => c.errorM <= REJECT_MEAN_ERROR_M && usable(c.coordinates))
    .sort((a, b) => a.errorM - b.errorM);

  const best = scored[0];
  if (best) {
    return finishMatch(best.coordinates, best.confidence, best.rawPointCount);
  }

  const stitched = snapped ? stitchAlongSnappedPaths(snapped) : null;
  if (stitched && stitched.length >= 2 && usable(stitched)) {
    return finishMatch(stitched, null, stitched.length);
  }

  // Nothing nearby to snap or route onto — keep the taps, don't jump to a
  // distant road the walking router invented.
  if (routeFrom.length >= 2 && usable(routeFrom)) {
    return finishMatch(routeFrom, null, routeFrom.length);
  }
  return null;
}

function finishMatch(
  coordinates: LngLat[],
  confidence: number | null,
  rawPointCount: number
): MapMatchResult | null {
  if (coordinates.length < 2) return null;
  return {
    coordinates: simplifyPolyline(coordinates, {
      epsilonM: SNAP_EDIT_EPSILON_M,
      maxPoints: SNAP_EDIT_MAX,
    }),
    confidence,
    rawPointCount,
  };
}

/** Higher = more like a walkable path than a carriageway. */
export function footpathPreference(className: string, typeName: string): number {
  const cls = className.toLowerCase();
  const typ = typeName.toLowerCase();
  if (['footway', 'steps', 'bridleway', 'path', 'corridor'].includes(typ)) return 100;
  if (cls === 'path' || cls === 'pedestrian') return 90;
  if (cls === 'track' || typ === 'track') return 70;
  if (typ === 'cycleway' || cls === 'cycleway') return 55;
  if (cls === 'service' || typ === 'service') return 25;
  if (cls === 'street' || cls === 'street_limited' || cls === 'tertiary') return 12;
  if (['secondary', 'primary', 'trunk', 'motorway', 'motorway_link', 'trunk_link'].includes(cls)) {
    return 0;
  }
  return 18;
}

/** Mean metres from each tap to the nearest vertex/segment of `line`. */
export function meanDistanceToLine(taps: LngLat[], line: LngLat[]): number {
  if (taps.length === 0 || line.length < 2) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (const tap of taps) {
    sum += nearestOnLine(tap, line).distM;
  }
  return sum / taps.length;
}

type SnappedTap = {
  coords: LngLat[];
  paths: (TilePath | null)[];
  hits: (LineHit | null)[];
};

async function snapTapsToFootpaths(taps: LngLat[], token: string): Promise<SnappedTap | null> {
  try {
    const paths = await Promise.all(taps.map((pt) => tilequeryBestPath(pt, token)));
    if (!paths.some(Boolean)) return null;
    const coords: LngLat[] = [];
    const hits: (LineHit | null)[] = [];
    for (let i = 0; i < taps.length; i++) {
      const path = paths[i];
      if (!path) {
        coords.push(taps[i]);
        hits.push(null);
        continue;
      }
      coords.push(path.coord);
      hits.push(path.line ? nearestOnLine(taps[i], path.line) : null);
    }
    return { coords, paths, hits };
  } catch {
    return null;
  }
}

/**
 * Snap a single tap onto the nearest path-like feature.
 * Returns the original point when offline, unconfigured, or nothing is nearby.
 */
export async function snapTapToFootpath(pt: LngLat): Promise<LngLat> {
  const { getMapboxToken } = await import('./mapbox.ts');
  const token = getMapboxToken();
  if (!token) return pt;
  try {
    const path = await tilequeryBestPath(pt, token);
    return path ? path.coord : pt;
  } catch {
    return pt;
  }
}

export type PathFeature = {
  id?: number | string;
  layer?: { id?: string } | string;
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Record<string, unknown> | null;
};

/**
 * Snap a tap onto a path-like GeoJSON feature (rendered map query or Tilequery).
 */
export function snapPointToPathFeatures(pt: LngLat, features: PathFeature[]): LngLat | null {
  const path = bestPathFromFeatures(pt, preferOverlayFeatures(features));
  return path ? path.coord : null;
}

function preferOverlayFeatures(features: PathFeature[]): PathFeature[] {
  const overlay = features.filter((f) => /bt-osm-paths/.test(featureLayerName(f)));
  return overlay.length > 0 ? overlay : features;
}

function featureLayerName(f: PathFeature): string {
  if (typeof f.layer === 'string' && f.layer) return f.layer;
  if (f.layer && typeof f.layer === 'object' && f.layer.id) return f.layer.id;
  return String(f.properties?.layer ?? '');
}

function bestPathFromFeatures(pt: LngLat, features: PathFeature[]): TilePath | null {
  let best: TilePath | null = null;
  let bestScore = -Infinity;
  for (const f of features) {
    const line = lineFromGeometry(f.geometry, pt);
    // Tilequery answers with a Point: the closest spot on the feature.
    const point = line ? null : pointFromGeometry(f.geometry);
    if ((!line || line.length < 2) && !point) continue;
    const className = String(f.properties?.class ?? '');
    const typeName = String(f.properties?.type ?? '');
    const layer = featureLayerName(f);
    if (/contour|hillshade|landcover|landuse|water|admin|boundary|building|label/.test(layer)) {
      continue;
    }
    if (f.properties?.ele != null && !className && !typeName) continue;
    if (
      !className &&
      !typeName &&
      !/path|foot|bridle|track|steps|pedestrian|trail|cycle|road|street|minor/.test(layer)
    ) {
      continue;
    }
    let pref = footpathPreference(className, typeName);
    if (
      pref < 55 &&
      /path|foot|bridle|track|steps|pedestrian|trail|cycle/i.test(`${className} ${typeName} ${layer}`)
    ) {
      pref = Math.max(pref, 80);
    }
    if (pref < 12) continue;
    const hit = line && line.length >= 2 ? nearestOnLine(pt, line) : null;
    const coord = hit ? hit.coord : (point as LngLat);
    const dist = hit
      ? hit.distM
      : distanceM({ lat: pt[1], lng: pt[0] }, { lat: coord[1], lng: coord[0] });
    if (dist > SNAP_MAX_M) continue;
    const score = pref - dist * 1.4;
    if (score > bestScore) {
      bestScore = score;
      best = {
        id: String(f.id ?? f.properties?.id ?? `${className}:${typeName}`),
        coord,
        line: hit ? line : null,
        className,
        typeName,
        distanceM: dist,
      };
    }
  }
  return best;
}

/** True when both taps sit on `line` and the line actually spans them. */
export function lineFollowsTaps(line: LngLat[], a: LngLat, b: LngLat): boolean {
  if (line.length < 2) return false;
  const ha = nearestOnLine(a, line);
  const hb = nearestOnLine(b, line);
  if (ha.distM > FOLLOW_MAX_OFF_M || hb.distM > FOLLOW_MAX_OFF_M) return false;
  const slice = sliceLine(line, ha, hb);
  const along = lineLengthM(slice);
  const straight = distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
  if (straight > 25 && along < straight * 0.55) return false;
  if (along > straight * MATCH_MAX_RATIO + MATCH_SLACK_M) return false;
  return true;
}

/** True when `route` stays near the taps and isn't a long-way-around detour. */
export function routeFollowsTaps(taps: LngLat[], route: LngLat[]): boolean {
  if (taps.length === 0 || route.length < 2) return false;
  if (meanDistanceToLine(taps, route) > REJECT_MEAN_ERROR_M) return false;
  return lineLengthM(route) <= lineLengthM(taps) * MATCH_MAX_RATIO + MATCH_SLACK_M;
}

function lineLengthM(line: LngLat[]): number {
  let n = 0;
  for (let i = 1; i < line.length; i++) {
    n += distanceM(
      { lat: line[i - 1][1], lng: line[i - 1][0] },
      { lat: line[i][1], lng: line[i][0] }
    );
  }
  return n;
}

/**
 * Place or move a single waypoint. One tap → one pin, snapped onto a nearby
 * path. Path-following densify is only for the explicit rematch action.
 */
export async function placeSnappedWaypoint(
  existing: LngLat[],
  tap: LngLat,
  replaceIndex?: number | null
): Promise<LngLat[]> {
  const replacing =
    replaceIndex != null && replaceIndex >= 0 && replaceIndex < existing.length;

  const { getMapboxToken } = await import('./mapbox.ts');
  const token = getMapboxToken();
  if (!token) {
    return replacing
      ? existing.map((p, i) => (i === replaceIndex ? tap : p))
      : appendWaypoint(existing, tap);
  }

  try {
    const path = await tilequeryBestPath(tap, token);
    const next = path ? path.coord : tap;
    if (replacing) {
      return existing.map((p, i) => (i === replaceIndex ? next : p));
    }
    return appendWaypoint(existing, next);
  } catch {
    return replacing
      ? existing.map((p, i) => (i === replaceIndex ? tap : p))
      : appendWaypoint(existing, tap);
  }
}

function sameWaypoint(a: LngLat, b: LngLat): boolean {
  return distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) < MIN_WAYPOINT_SPACING_M;
}

function appendWaypoint(existing: LngLat[], next: LngLat): LngLat[] {
  if (existing.length === 0) return [next];
  if (sameWaypoint(existing[existing.length - 1], next)) return existing;
  return [...existing, next];
}

/** Follow `pathLine` from the last waypoint to `nextSnapped`. */
export function appendAlongPath(
  existing: LngLat[],
  pathLine: LngLat[],
  nextSnapped: LngLat
): LngLat[] {
  if (existing.length === 0) return [nextSnapped];
  if (pathLine.length < 2) return [...existing, nextSnapped];
  const prev = existing[existing.length - 1];
  const prevHit = nearestOnLine(prev, pathLine);
  const nextHit = nearestOnLine(nextSnapped, pathLine);
  const slice = sliceLine(pathLine, prevHit, nextHit);
  const simplified = simplifyPolyline(slice, {
    epsilonM: SNAP_EDIT_EPSILON_M,
    maxPoints: 32,
  });
  const next = [...existing.slice(0, -1), ...simplified];
  if (next.length > SNAP_EDIT_MAX) {
    return simplifyPolyline(next, {
      epsilonM: SNAP_EDIT_EPSILON_M,
      maxPoints: SNAP_EDIT_MAX,
    });
  }
  return next;
}

function stitchAlongSnappedPaths(snapped: SnappedTap): LngLat[] | null {
  const { coords, paths } = snapped;
  if (coords.length < 2) return null;
  const out: LngLat[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = paths[i - 1];
    const b = paths[i];
    const line =
      a?.line && lineFollowsTaps(a.line, coords[i - 1], coords[i])
        ? a.line
        : b?.line && lineFollowsTaps(b.line, coords[i - 1], coords[i])
          ? b.line
          : null;
    if (line) {
      const from = nearestOnLine(coords[i - 1], line);
      const to = nearestOnLine(coords[i], line);
      const slice = sliceLine(line, from, to);
      for (const p of slice.slice(1)) out.push(p);
    } else {
      out.push(coords[i]);
    }
  }
  return out.length >= 2 ? out : null;
}

async function tilequeryBestPath(pt: LngLat, token: string): Promise<TilePath | null> {
  const [lng, lat] = pt;
  const url =
    `https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/tilequery/${lng},${lat}.json` +
    `?radius=${TILEQUERY_RADIUS_M}&limit=15&layers=road&geometry=linestring&dedupe=true` +
    `&access_token=${encodeURIComponent(token)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { features?: PathFeature[] };
    return bestPathFromFeatures(pt, body.features ?? []);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function lineFromGeometry(
  geometry: { type?: string; coordinates?: unknown } | undefined,
  near: LngLat
): LngLat[] | null {
  if (!geometry?.coordinates) return null;
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    return asLine(geometry.coordinates);
  }
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    const parts = geometry.coordinates as unknown[];
    let best: LngLat[] | null = null;
    let bestDist = Infinity;
    for (const part of parts) {
      const line = asLine(part);
      if (!line) continue;
      const dist = nearestOnLine(near, line).distM;
      if (dist < bestDist) {
        best = line;
        bestDist = dist;
      }
    }
    return best;
  }
  return null;
}

function pointFromGeometry(
  geometry: { type?: string; coordinates?: unknown } | undefined
): LngLat | null {
  if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) return null;
  const [lng, lat] = geometry.coordinates as unknown[];
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [lng, lat];
}

function asLine(raw: unknown): LngLat[] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const out: LngLat[] = [];
  for (const c of raw) {
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null;
    out.push([c[0], c[1]]);
  }
  return out.length >= 2 ? out : null;
}

async function mapboxMatch(
  coords: LngLat[],
  token: string,
  profile: 'walking' | 'cycling',
  opts?: { ignoreAccess?: boolean }
): Promise<MapMatchResult | null> {
  const thinned = thinWaypoints(coords, 100);
  if (thinned.length < 2) return null;
  const path = thinned.map(([lng, lat]) => `${lng},${lat}`).join(';');
  const radiuses = thinned.map(() => MATCH_RADIUS_M).join(';');
  const ignore = opts?.ignoreAccess ? '&ignore=access' : '';
  const url =
    `https://api.mapbox.com/matching/v5/mapbox/${profile}/${path}` +
    `?geometries=geojson&overview=full&tidy=false&radiuses=${radiuses}` +
    `${ignore}&access_token=${encodeURIComponent(token)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const body = (await res.json()) as {
      code?: string;
      matchings?: {
        confidence?: number;
        geometry?: { coordinates?: LngLat[] };
      }[];
    };
    if (body.code !== 'Ok' || !body.matchings?.length) return null;
    const sorted = [...body.matchings].sort(
      (a, b) => (b.confidence ?? 0) - (a.confidence ?? 0)
    );
    const matched = sorted[0].geometry?.coordinates;
    if (!matched || matched.length < 2) return null;
    return {
      coordinates: matched,
      confidence: typeof sorted[0].confidence === 'number' ? sorted[0].confidence : null,
      rawPointCount: matched.length,
    };
  } catch {
    return null;
  }
}

async function mapboxDirections(
  coords: LngLat[],
  token: string,
  profile: 'walking' | 'cycling'
): Promise<MapMatchResult | null> {
  const thinned = thinWaypoints(coords, 25);
  if (thinned.length < 2) return null;
  const path = thinned.map(([lng, lat]) => `${lng},${lat}`).join(';');
  const url =
    `https://api.mapbox.com/directions/v5/mapbox/${profile}/${path}` +
    `?geometries=geojson&overview=full&continue_straight=true` +
    `&access_token=${encodeURIComponent(token)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const body = (await res.json()) as {
      code?: string;
      routes?: { geometry?: { coordinates?: LngLat[] } }[];
    };
    if (body.code !== 'Ok' || !body.routes?.[0]?.geometry?.coordinates) return null;
    const matched = body.routes[0].geometry.coordinates;
    if (matched.length < 2) return null;
    return { coordinates: matched, confidence: null, rawPointCount: matched.length };
  } catch {
    return null;
  }
}

export type RoutedLeg = {
  coordinates: LngLat[];
  /** False when no path could be found and the leg is a straight line. */
  routed: boolean;
  /**
   * Metres at the ends of a routed leg that are straight joins, because a stop
   * sat away from any mapped path.
   */
  offPathM?: number;
};

/** A stop this close to the path it routes from is simply "on" it. */
const ON_PATH_M = 25;

/**
 * The router may start or finish this far from the stop it was given; the gap
 * is joined with a straight line. A summit or a crag is often off the mapped
 * path network, and stopping the route short there is better than no route.
 */
const LEG_END_MAX_M = 350;
/**
 * A path between two stops can wind a long way round a valley, so be generous;
 * this only rejects the router sending you off round the road network.
 */
const LEG_MAX_RATIO = 6;
const LEG_SLACK_M = 400;
const LEG_EPSILON_M = 4;
const LEG_MAX_POINTS = 240;
/** Closer than this there is nothing to route. */
const LEG_MIN_M = 12;

/**
 * Follow paths from one stop to the next, the way a route planner should.
 * Always resolves: a straight line (routed: false) when there is no token, no
 * signal, or no believable path.
 */
export async function routeLeg(a: LngLat, b: LngLat): Promise<RoutedLeg> {
  const straight: RoutedLeg = { coordinates: [a, b], routed: false };
  const direct = distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
  if (direct < LEG_MIN_M) return { coordinates: [a, b], routed: true };

  const { getMapboxToken } = await import('./mapbox.ts');
  const token = getMapboxToken();
  if (!token) return straight;

  const route =
    (await walkingLeg(a, b, token, { preferPaths: true })) ??
    (await walkingLeg(a, b, token, { preferPaths: false }));
  if (!route) return straight;
  if (route.startOffM > LEG_END_MAX_M || route.endOffM > LEG_END_MAX_M) return straight;
  if (lineLengthM(route.coordinates) > direct * LEG_MAX_RATIO + LEG_SLACK_M) return straight;

  // Legs must meet exactly at the stops, or the drawn route shows gaps.
  const joined = dedupeClose([a, ...route.coordinates, b]);
  return {
    coordinates: simplifyPolyline(joined, {
      epsilonM: LEG_EPSILON_M,
      maxPoints: LEG_MAX_POINTS,
    }),
    routed: true,
    offPathM:
      (route.startOffM > ON_PATH_M ? route.startOffM : 0) +
      (route.endOffM > ON_PATH_M ? route.endOffM : 0),
  };
}

async function walkingLeg(
  a: LngLat,
  b: LngLat,
  token: string,
  opts: { preferPaths: boolean }
): Promise<{ coordinates: LngLat[]; startOffM: number; endOffM: number } | null> {
  // walkway_bias 1 = prefer footpaths over roads; the default leans to roads.
  const bias = opts.preferPaths ? '&walkway_bias=1' : '';
  const url =
    `https://api.mapbox.com/directions/v5/mapbox/walking/${a[0]},${a[1]};${b[0]},${b[1]}` +
    `?geometries=geojson&overview=full${bias}&access_token=${encodeURIComponent(token)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      code?: string;
      routes?: { geometry?: { coordinates?: LngLat[] } }[];
      waypoints?: { distance?: number }[];
    };
    const coordinates = body.routes?.[0]?.geometry?.coordinates;
    if (body.code !== 'Ok' || !coordinates || coordinates.length < 2) return null;
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    return {
      coordinates,
      startOffM:
        body.waypoints?.[0]?.distance ??
        distanceM({ lat: a[1], lng: a[0] }, { lat: first[1], lng: first[0] }),
      endOffM:
        body.waypoints?.[1]?.distance ??
        distanceM({ lat: b[1], lng: b[0] }, { lat: last[1], lng: last[0] }),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function nearestOnLine(pt: LngLat, line: LngLat[]): LineHit {
  let best: LineHit = { coord: line[0], distM: Infinity, index: 0, t: 0 };
  const p = { lng: pt[0], lat: pt[1] };
  for (let i = 0; i < line.length - 1; i++) {
    const a = { lng: line[i][0], lat: line[i][1] };
    const b = { lng: line[i + 1][0], lat: line[i + 1][1] };
    const hit = projectOnSegment(p, a, b);
    if (hit.distM < best.distM) {
      best = { coord: [hit.lng, hit.lat], distM: hit.distM, index: i, t: hit.t };
    }
  }
  return best;
}

function projectOnSegment(
  p: { lat: number; lng: number },
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): { lat: number; lng: number; distM: number; t: number } {
  const ax = a.lng;
  const ay = a.lat;
  const bx = b.lng;
  const by = b.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.lng - ax) * dx + (p.lat - ay) * dy) / len2));
  const lat = ay + t * dy;
  const lng = ax + t * dx;
  return { lat, lng, t, distM: distanceM(p, { lat, lng }) };
}

/** Vertices along `line` from hit A to hit B, inclusive. */
export function sliceLine(line: LngLat[], from: LineHit, to: LineHit): LngLat[] {
  const reverse =
    from.index > to.index || (from.index === to.index && from.t > to.t + 1e-9);
  const a = reverse ? to : from;
  const b = reverse ? from : to;
  const start = lerp(line[a.index], line[a.index + 1] ?? line[a.index], a.t);
  const end = lerp(line[b.index], line[b.index + 1] ?? line[b.index], b.t);
  const mid: LngLat[] = [];
  for (let i = a.index + 1; i <= b.index; i++) {
    mid.push(line[i]);
  }
  const seq = [start, ...mid, end];
  const out = reverse ? seq.reverse() : seq;
  return dedupeClose(out);
}

function lerp(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function dedupeClose(coords: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const c of coords) {
    const prev = out[out.length - 1];
    if (!prev || distanceM({ lng: prev[0], lat: prev[1] }, { lng: c[0], lat: c[1] }) > 0.4) {
      out.push(c);
    }
  }
  return out.length >= 2 ? out : coords.slice(0, 2);
}

function thinWaypoints(coords: LngLat[], max: number): LngLat[] {
  if (coords.length <= max) return coords;
  const out: LngLat[] = [];
  const step = (coords.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) {
    const idx = Math.round(i * step);
    out.push(coords[Math.min(idx, coords.length - 1)]);
  }
  return out;
}
