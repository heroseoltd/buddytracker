/**
 * Distance and bearing between two lat/lng pairs. Haversine plus the
 * initial-bearing formula — no dependency needed for either.
 */

const EARTH_RADIUS_M = 6_371_008.8; // IUGG mean radius

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export type LatLng = { lat: number; lng: number };

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Initial bearing from `a` to `b`, in degrees clockwise from true north.
 *
 * "Initial" matters: on a great circle the bearing changes as you travel. Over
 * the distances a walking party spans the difference is negligible, but the
 * name is honest about what it returns.
 */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS_POINTS = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
] as const;

export type CompassPoint = (typeof COMPASS_POINTS)[number];

/** Nearest 16-point compass label. */
export function compassPoint(deg: number): CompassPoint {
  const normalised = ((deg % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(normalised / 22.5) % 16];
}

/**
 * Metres per degree of latitude/longitude at a given latitude — enough for
 * projecting a small area onto a flat plane, which is all the map view needs.
 *
 * Spherical, deliberately: `distanceM` is haversine on a sphere, and a pin
 * plotted by this projection must sit at the distance the label beside it
 * claims. The WGS84 ellipsoidal series is more accurate in absolute terms but
 * disagrees with the sphere by ~0.1% at UK latitudes, which would show up as a
 * pin and its own distance readout quietly contradicting each other.
 */
export function metresPerDegree(lat: number): { perLat: number; perLng: number } {
  const perDegree = (EARTH_RADIUS_M * Math.PI) / 180;
  return {
    perLat: perDegree,
    perLng: perDegree * Math.cos(toRad(lat)),
  };
}

/**
 * Project `point` onto a local east/north plane centred on `origin`, in metres.
 *
 * The longitude scale is taken at the *midpoint* latitude rather than the
 * origin's. Metres-per-degree-of-longitude shrinks as you move north, so using
 * the origin's value overstates the easting of anything far to the north — about
 * 3.5m over a 3km leg at UK latitudes. The midpoint halves that error to well
 * under a metre, which is what keeps this agreeing with the haversine distance.
 */
export function toLocalPlane(origin: LatLng, point: LatLng): { east: number; north: number } {
  const { perLat } = metresPerDegree(origin.lat);
  const { perLng } = metresPerDegree((origin.lat + point.lat) / 2);
  return {
    east: (point.lng - origin.lng) * perLng,
    north: (point.lat - origin.lat) * perLat,
  };
}

/** "820m" / "1.4km" — rounded the way a walker reads it, not to the metre. */
export function formatDistance(m: number | null): string {
  if (m == null || !Number.isFinite(m)) return '—';
  if (m < 10) return `${Math.round(m)}m`;
  if (m < 1000) return `${Math.round(m / 10) * 10}m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m / 1000)}km`;
}
