/**
 * Minimal GPX track/route parser + writer.
 */

import { distanceM, toLocalPlane } from './bearing.ts';
import { shouldConnectTrail } from './gpsFilter.ts';
import type { TrailPoint } from '../types/party.ts';

export type GpxTrack = {
  id: string;
  name: string;
  coordinates: [number, number][];
  /** Metres ASL per coordinate; null when unknown. Same length as coordinates when set. */
  elevations?: (number | null)[];
  /**
   * Original sketch taps / course stops ([lng, lat]). Kept when the line is
   * densified by snap-to-path so turn-by-turn can still number 1, 2, Finish.
   */
  controlPoints?: [number, number][];
  /** Present when synced to the party. */
  partyId?: string | null;
  userId?: string | null;
  createdAt?: number;
};

export type RouteElevationStats = {
  gainM: number;
  lossM: number;
  minM: number;
  maxM: number;
  samples: number;
};

/** Ignore smaller DEM / GPS altitude jitter when summing ascent/descent. */
const ELEV_NOISE_M = 3;

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isoUtc(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Thin a dense track so Realtime / jsonb stay light (~hiking route size).
 * Elevations (if provided) are sampled at the same indices.
 */
export function decimateCoordinates(
  coords: [number, number][],
  maxPoints = 1_500,
  elevations?: (number | null)[]
): { coordinates: [number, number][]; elevations?: (number | null)[] } {
  if (coords.length <= maxPoints) {
    return {
      coordinates: coords,
      elevations:
        elevations && elevations.length === coords.length ? elevations : undefined,
    };
  }
  const coordinates: [number, number][] = [];
  const elevOut: (number | null)[] | undefined =
    elevations && elevations.length === coords.length ? [] : undefined;
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(Math.round(i * step), coords.length - 1);
    coordinates.push(coords[idx]);
    elevOut?.push(elevations![idx] ?? null);
  }
  return { coordinates, elevations: elevOut };
}

/** Perpendicular distance from P to segment A→B in metres (local EN plane). */
function perpendicularDistanceM(
  p: [number, number],
  a: [number, number],
  b: [number, number]
): number {
  const P = { lat: p[1], lng: p[0] };
  const A = { lat: a[1], lng: a[0] };
  const B = { lat: b[1], lng: b[0] };
  const ab = distanceM(A, B);
  if (ab < 1e-3) return distanceM(P, A);

  const pp = toLocalPlane(A, P);
  const bb = toLocalPlane(A, B);
  const len2 = bb.east * bb.east + bb.north * bb.north;
  const t = Math.max(0, Math.min(1, (pp.east * bb.east + pp.north * bb.north) / len2));
  const dx = pp.east - bb.east * t;
  const dy = pp.north - bb.north * t;
  return Math.hypot(dx, dy);
}

function douglasPeucker(coords: [number, number][], epsilonM: number): [number, number][] {
  if (coords.length <= 2) return coords.slice();
  let maxDist = 0;
  let maxIdx = 0;
  const first = coords[0];
  const last = coords[coords.length - 1];
  for (let i = 1; i < coords.length - 1; i++) {
    const d = perpendicularDistanceM(coords[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilonM) {
    const left = douglasPeucker(coords.slice(0, maxIdx + 1), epsilonM);
    const right = douglasPeucker(coords.slice(maxIdx), epsilonM);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/**
 * Shape-preserving simplify for editable plan waypoints.
 * Prefer this after Map Matching — `overview=full` returns hundreds of vertices.
 */
export function simplifyPolyline(
  coords: [number, number][],
  opts?: { epsilonM?: number; maxPoints?: number }
): [number, number][] {
  if (coords.length <= 2) return coords.slice();
  let epsilon = opts?.epsilonM ?? 20;
  const maxPoints = opts?.maxPoints ?? 40;
  let out = douglasPeucker(coords, epsilon);
  let guard = 0;
  while (out.length > maxPoints && guard < 14) {
    epsilon *= 1.55;
    out = douglasPeucker(coords, epsilon);
    guard += 1;
  }
  if (out.length > maxPoints) {
    return decimateCoordinates(out, maxPoints).coordinates;
  }
  return out;
}

/** Build a followable track from map-tapped waypoints ([lng, lat]). */
export function trackFromCoordinates(
  coordinates: [number, number][],
  name = 'Planned route',
  elevations?: (number | null)[],
  opts?: { controlPoints?: [number, number][] }
): GpxTrack | null {
  if (coordinates.length < 2) return null;
  const thinned = decimateCoordinates(
    coordinates,
    1_500,
    elevations && elevations.length === coordinates.length ? elevations : undefined
  );
  const controlPoints = sanitizeControlPoints(opts?.controlPoints);
  return {
    id: `gpx-${Date.now()}`,
    name: (name || 'Planned route').slice(0, 80),
    coordinates: thinned.coordinates,
    elevations: thinned.elevations,
    controlPoints,
  };
}

function sanitizeControlPoints(
  pts?: [number, number][] | null
): [number, number][] | undefined {
  if (!pts || pts.length < 2) return undefined;
  const out: [number, number][] = [];
  for (const p of pts) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const lng = Number(p[0]);
    const lat = Number(p[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      distanceM({ lat: prev[1], lng: prev[0] }, { lat, lng }) < 8
    ) {
      continue;
    }
    out.push([lng, lat]);
  }
  return out.length >= 2 ? out : undefined;
}

/** Path length in metres for [lng, lat] coordinates. */
export function routeDistanceM(coordinates: [number, number][]): number {
  if (coordinates.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const [lng0, lat0] = coordinates[i - 1];
    const [lng1, lat1] = coordinates[i];
    sum += distanceM({ lat: lat0, lng: lng0 }, { lat: lat1, lng: lng1 });
  }
  return sum;
}

/** Ascent / descent / range from a parallel elevations array. */
export function routeElevationStats(
  elevations: (number | null)[] | undefined | null
): RouteElevationStats | null {
  if (!elevations || elevations.length < 2) return null;
  let gain = 0;
  let loss = 0;
  let minM: number | null = null;
  let maxM: number | null = null;
  let last: number | null = null;
  let samples = 0;

  for (const e of elevations) {
    if (e == null || !Number.isFinite(e)) continue;
    samples += 1;
    minM = minM == null ? e : Math.min(minM, e);
    maxM = maxM == null ? e : Math.max(maxM, e);
    if (last != null) {
      const d = e - last;
      if (d > ELEV_NOISE_M) gain += d;
      else if (d < -ELEV_NOISE_M) loss += -d;
    }
    last = e;
  }

  if (samples < 2 || minM == null || maxM == null) return null;
  return { gainM: gain, lossM: loss, minM, maxM, samples };
}

/** Remaining climb from `fromIndex` along the route (inclusive of forward segments). */
export function remainingAscentM(
  elevations: (number | null)[] | undefined | null,
  fromIndex: number
): number | null {
  if (!elevations || elevations.length < 2) return null;
  const start = Math.max(0, Math.min(fromIndex, elevations.length - 1));
  let gain = 0;
  let last: number | null = null;
  let samples = 0;
  for (let i = start; i < elevations.length; i++) {
    const e = elevations[i];
    if (e == null || !Number.isFinite(e)) continue;
    samples += 1;
    if (last != null) {
      const d = e - last;
      if (d > ELEV_NOISE_M) gain += d;
    }
    last = e;
  }
  return samples < 2 ? null : gain;
}

/** Compact label: "↑ 420 m · ↓ 95 m" or null when unknown. */
export function formatRouteElevation(
  stats: RouteElevationStats | null | undefined
): string | null {
  if (!stats) return null;
  const up = Math.round(stats.gainM);
  const down = Math.round(stats.lossM);
  if (up === 0 && down === 0) {
    return `${Math.round(stats.minM)}–${Math.round(stats.maxM)} m`;
  }
  return `↑ ${up} m · ↓ ${down} m`;
}

export type ElevationProfilePoint = { distM: number; elevM: number };

/** Fill holes between known samples so a profile doesn't drop mid-climb. */
export function interpolateElevationGaps(
  elevations: (number | null)[]
): (number | null)[] {
  const out = elevations.map((e) => (e != null && Number.isFinite(e) ? e : null));
  let i = 0;
  while (i < out.length) {
    if (out[i] != null) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < out.length && out[j] == null) j += 1;
    const prev = i > 0 ? out[i - 1] : null;
    const next = j < out.length ? out[j] : null;
    if (prev == null && next == null) {
      i = j;
      continue;
    }
    if (prev == null) {
      for (let k = i; k < j; k++) out[k] = next;
    } else if (next == null) {
      for (let k = i; k < j; k++) out[k] = prev;
    } else {
      const span = j - (i - 1);
      for (let k = i; k < j; k++) {
        const t = (k - (i - 1)) / span;
        out[k] = prev + t * (next - prev);
      }
    }
    i = j;
  }
  return out;
}

/** Distance vs elevation along a planned GPX (interpolates unknown samples). */
export function plannedElevationProfile(
  coordinates: [number, number][],
  elevations?: (number | null)[]
): ElevationProfilePoint[] {
  if (!elevations || elevations.length !== coordinates.length) return [];
  const filled = interpolateElevationGaps(elevations);
  const out: ElevationProfilePoint[] = [];
  let dist = 0;
  for (let i = 0; i < coordinates.length; i++) {
    if (i > 0) {
      const [lng0, lat0] = coordinates[i - 1]!;
      const [lng1, lat1] = coordinates[i]!;
      dist += distanceM({ lat: lat0, lng: lng0 }, { lat: lat1, lng: lng1 });
    }
    const e = filled[i];
    if (e != null && Number.isFinite(e)) out.push({ distM: dist, elevM: e });
  }
  return out;
}

/** Distance vs GPS altitude along a recorded trail. */
export function recordedElevationProfile(points: TrailPoint[]): ElevationProfilePoint[] {
  const out: ElevationProfilePoint[] = [];
  let dist = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (i > 0) {
      const prev = points[i - 1]!;
      if (
        shouldConnectTrail(
          {
            lat: prev.lat,
            lng: prev.lng,
            recordedAt: prev.recordedAt,
            accuracy: prev.accuracy,
          },
          { lat: p.lat, lng: p.lng, recordedAt: p.recordedAt, accuracy: p.accuracy }
        )
      ) {
        dist += distanceM(prev, p);
      }
    }
    if (p.altitude != null && Number.isFinite(p.altitude)) {
      out.push({ distM: dist, elevM: p.altitude });
    }
  }
  return out;
}

/**
 * Pack for route_overlays jsonb — GeoJSON Position with optional elevation.
 */
export function packTrackCoordinates(track: GpxTrack): number[][] {
  return track.coordinates.map((c, i) => {
    const e = track.elevations?.[i];
    if (e != null && Number.isFinite(e)) return [c[0], c[1], e];
    return [c[0], c[1]];
  });
}

/**
 * Unpack overlays that may store [lng, lat] or [lng, lat, ele].
 */
export function unpackTrackCoordinates(raw: unknown): {
  coordinates: [number, number][];
  elevations?: (number | null)[];
} | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const coordinates: [number, number][] = [];
  const elevations: (number | null)[] = [];
  let anyEle = false;
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    coordinates.push([lng, lat]);
    const ele = pt.length >= 3 ? Number(pt[2]) : NaN;
    if (Number.isFinite(ele)) {
      elevations.push(ele);
      anyEle = true;
    } else {
      elevations.push(null);
    }
  }
  if (coordinates.length < 2) return null;
  return {
    coordinates,
    elevations: anyEle ? elevations : undefined,
  };
}

/**
 * Parse a GPX 1.0/1.1 string. Prefers <rtept> (a course) over <trkpt>
 * so a file that contains both does not import twice.
 */
export function parseGpx(xml: string, fallbackName = 'Imported route'): GpxTrack | null {
  const rte = collectGpxPoints(xml, 'rtept');
  const trk = collectGpxPoints(xml, 'trkpt');
  const chosen = rte.coords.length >= 2 ? rte : trk;
  if (chosen.coords.length < 2) return null;

  const nameMatch = /<name[^>]*>([^<]+)<\/name>/i.exec(xml);
  const name = nameMatch ? decodeXmlEntities(nameMatch[1].trim()) : fallbackName;
  const thinned = decimateCoordinates(
    chosen.coords,
    1_500,
    chosen.anyEle ? chosen.elevations : undefined
  );

  return {
    id: `gpx-${Date.now()}`,
    name: (name || fallbackName).slice(0, 80),
    coordinates: thinned.coordinates,
    elevations: thinned.elevations,
  };
}

function collectGpxPoints(
  xml: string,
  tag: 'trkpt' | 'rtept'
): {
  coords: [number, number][];
  elevations: (number | null)[];
  anyEle: boolean;
} {
  const coords: [number, number][] = [];
  const elevations: (number | null)[] = [];
  let anyEle = false;
  const re =
    tag === 'rtept'
      ? /<rtept\s+([^>]+)>([\s\S]*?)<\/rtept>/gi
      : /<trkpt\s+([^>]+)>([\s\S]*?)<\/trkpt>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const body = m[2];
    const latM = /\blat\s*=\s*"([-0-9.]+)"/i.exec(attrs);
    const lonM = /\blon\s*=\s*"([-0-9.]+)"/i.exec(attrs);
    if (!latM || !lonM) continue;
    const lat = Number(latM[1]);
    const lng = Number(lonM[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    coords.push([lng, lat]);
    const eleM = /<ele[^>]*>\s*([-0-9.]+)\s*<\/ele>/i.exec(body);
    if (eleM) {
      const ele = Number(eleM[1]);
      if (Number.isFinite(ele)) {
        elevations.push(ele);
        anyEle = true;
        continue;
      }
    }
    elevations.push(null);
  }
  return { coords, elevations, anyEle };
}

export type GpxCoursePoint = {
  lat: number;
  lng: number;
  altitude?: number | null;
};

function coursePointXml(
  tag: 'rtept' | 'trkpt',
  p: GpxCoursePoint,
  label?: string
): string {
  const elev =
    p.altitude != null && Number.isFinite(p.altitude)
      ? `\n        <ele>${p.altitude.toFixed(1)}</ele>`
      : '';
  const name = label ? `\n        <name>${escapeXml(label)}</name>` : '';
  return `      <${tag} lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${elev}${name}
      </${tag}>`;
}

/**
 * GPX 1.1 course for Garmin Connect / Explore: a <rte> (what they save as a
 * course) plus a <trk> without timestamps so other apps still open it.
 */
export function buildGpxCourseXml(opts: {
  name: string;
  points: GpxCoursePoint[];
  creator?: string;
}): string {
  const name = escapeXml((opts.name || 'Trailmates route').slice(0, 80));
  const creator = escapeXml(opts.creator ?? 'Trailmates');
  const pts = opts.points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const last = pts.length - 1;
  const rtepts = pts
    .map((p, i) =>
      coursePointXml('rtept', p, i === 0 ? 'Start' : i === last ? 'Finish' : undefined)
    )
    .join('\n');
  const trkpts = pts.map((p) => coursePointXml('trkpt', p)).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${creator}"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${name}</name>
  </metadata>
  <rte>
    <name>${name}</name>
    <type>Course</type>
${rtepts}
  </rte>
  <trk>
    <name>${name}</name>
    <type>Course</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function coursePointsFromCoordinates(
  coordinates: [number, number][],
  elevations?: (number | null)[]
): GpxCoursePoint[] {
  return coordinates
    .map(([lng, lat], i) => {
      const raw = elevations?.[i];
      return {
        lat,
        lng,
        altitude: raw != null && Number.isFinite(raw) ? raw : null,
      };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

/**
 * Build a GPX 1.1 track from recorded trail points (with optional elevation + time).
 */
export function buildGpxXml(opts: {
  name: string;
  points: TrailPoint[];
  creator?: string;
}): string {
  const name = escapeXml((opts.name || 'Trailmates track').slice(0, 80));
  const creator = escapeXml(opts.creator ?? 'Trailmates');
  const pts = opts.points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  const trkpts = pts
    .map((p) => {
      const elev =
        p.altitude != null && Number.isFinite(p.altitude)
          ? `\n        <ele>${p.altitude.toFixed(1)}</ele>`
          : '';
      const time =
        p.recordedAt > 0 ? `\n        <time>${isoUtc(p.recordedAt)}</time>` : '';
      return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${elev}${time}
      </trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${creator}"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${name}</name>
    <time>${isoUtc(pts[0]?.recordedAt ?? Date.now())}</time>
  </metadata>
  <trk>
    <name>${name}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Safe filename stem from a display name. */
export function gpxFilename(name: string, at = Date.now()): string {
  const stem = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const stamp = new Date(at).toISOString().slice(0, 10);
  return `${stem || 'buddy-tracker'}-${stamp}.gpx`;
}
