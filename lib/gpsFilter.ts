import { distanceM, type LatLng } from './bearing.ts';

export type GpsSample = LatLng & {
  recordedAt: number;
  accuracy?: number | null;
};

/** Horizontal accuracy worse than this is not worth drawing as a track. */
export const TRAIL_MAX_ACCURACY_M = 45;
/** Instant jumps bigger than this are treated as GPS teleports, not walking. */
export const TRAIL_TELEPORT_M = 220;
/** Faster than a hard trail run — coastal GPS often “walks” across the bay. */
export const TRAIL_MAX_SPEED_MPS = 8;
/** Display: do not connect crumbs farther apart than this. */
export const TRAIL_GAP_M = 120;

/**
 * Drop a fix that would draw a line over the sea / across town.
 * First fix is always kept so the pin can appear.
 */
export function shouldKeepGpsFix(prev: GpsSample | null, next: GpsSample): boolean {
  if (!Number.isFinite(next.lat) || !Number.isFinite(next.lng)) return false;

  const accuracy = next.accuracy;
  if (accuracy != null && Number.isFinite(accuracy) && accuracy > TRAIL_MAX_ACCURACY_M * 2) {
    // >90 m: don't even move the pin; the last good fix is more honest.
    return prev == null;
  }

  if (prev == null) return true;

  const dist = distanceM(prev, next);
  const dtSec = Math.max(0, (next.recordedAt - prev.recordedAt) / 1000);
  const speed = dtSec > 0.4 ? dist / dtSec : dist > TRAIL_TELEPORT_M ? Infinity : 0;

  const nextAcc = accuracy;
  const prevAcc = prev.accuracy;
  const nextSharp = nextAcc != null && Number.isFinite(nextAcc) && nextAcc <= 18;
  const prevPoor = prevAcc == null || !Number.isFinite(prevAcc) || prevAcc > 45;
  // A sharp fix after a poor one is GPS reacquiring, not a walk across the bay.
  if (nextSharp && prevPoor && dist > TRAIL_TELEPORT_M && dtSec >= 3) {
    return true;
  }

  if (dist > TRAIL_TELEPORT_M && (speed > TRAIL_MAX_SPEED_MPS || dtSec < 25)) {
    return false;
  }
  if (speed > TRAIL_MAX_SPEED_MPS && dist > 40) return false;
  if (
    accuracy != null &&
    Number.isFinite(accuracy) &&
    accuracy > TRAIL_MAX_ACCURACY_M &&
    dist > 40
  ) {
    return false;
  }
  return true;
}

/** Drop teleports / junk so a stored trail can still render cleanly. */
export function filterTrailPoints<T extends GpsSample>(points: readonly T[]): T[] {
  const out: T[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (
      shouldKeepGpsFix(
        prev
          ? {
              lat: prev.lat,
              lng: prev.lng,
              recordedAt: prev.recordedAt,
              accuracy: prev.accuracy,
            }
          : null,
        {
          lat: p.lat,
          lng: p.lng,
          recordedAt: p.recordedAt,
          accuracy: p.accuracy,
        }
      )
    ) {
      out.push(p);
    }
  }
  return out;
}

/** Whether this crumb should be drawn as a continuation of the previous one. */
export function shouldConnectTrail(prev: GpsSample, next: GpsSample): boolean {
  const dist = distanceM(prev, next);
  if (dist > TRAIL_GAP_M) return false;
  const dtSec = Math.max(0.001, (next.recordedAt - prev.recordedAt) / 1000);
  if (dist / dtSec > TRAIL_MAX_SPEED_MPS && dist > 40) return false;
  return true;
}
