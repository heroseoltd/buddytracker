/**
 * Device heading for "point at buddy" / GPX follow.
 *
 * Prefer the OS fused compass (true north) over a raw magnetometer — the
 * magnetometer-only path is badly wrong when the phone isn't held flat.
 * When walking, GPS course is usually more stable than the compass.
 */

export type HeadingSample = {
  compassDeg: number | null;
  gpsHeadingDeg: number | null;
  speedMps: number | null;
};

const WALKING_MPS = 0.9;

/** Shortest-path interpolation on a 0–360 circle. */
export function lerpAngleDeg(from: number, to: number, t: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return (from + delta * t + 360) % 360;
}

/**
 * Pick a heading: GPS course while moving, otherwise compass.
 * Pass `{ preferCompass: true }` for a "where the phone points" map puck.
 */
export function fuseHeading(
  sample: HeadingSample,
  opts?: { preferCompass?: boolean }
): number | null {
  const gps = sample.gpsHeadingDeg;
  const speed = sample.speedMps ?? 0;
  const compass =
    sample.compassDeg != null && Number.isFinite(sample.compassDeg)
      ? ((sample.compassDeg % 360) + 360) % 360
      : null;
  if (opts?.preferCompass) {
    if (compass != null) return compass;
    if (gps != null && Number.isFinite(gps) && gps >= 0) return gps % 360;
    return null;
  }
  if (gps != null && Number.isFinite(gps) && gps >= 0 && speed >= WALKING_MPS) {
    return gps % 360;
  }
  if (compass != null) return compass;
  if (gps != null && Number.isFinite(gps) && gps >= 0) {
    return gps % 360;
  }
  return null;
}
