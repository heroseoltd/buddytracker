import { distanceM } from '@/lib/bearing';
import { filterTrailPoints, shouldConnectTrail } from '@/lib/gpsFilter';
import type { Buddy, Position, TrailPoint } from '@/types/party';

export type TripSummary = {
  durationMs: number;
  distanceWalkedM: number;
  elevationGainM: number | null;
  elevationLossM: number | null;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  avgSpeedKmh: number | null;
  furthestBuddyName: string | null;
  furthestBuddyM: number | null;
  pingCount: number;
};

/** Ignore smaller GPS altitude jitter when summing ascent/descent. */
const ELEV_NOISE_M = 3;

export function trailDistance(points: TrailPoint[]): number {
  const kept = filterTrailPoints(points);
  let sum = 0;
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1];
    const b = kept[i];
    if (
      !shouldConnectTrail(
        { lat: a.lat, lng: a.lng, recordedAt: a.recordedAt, accuracy: a.accuracy },
        { lat: b.lat, lng: b.lng, recordedAt: b.recordedAt, accuracy: b.accuracy }
      )
    ) {
      continue;
    }
    sum += distanceM(a, b);
  }
  return sum;
}

export function elevationFromTrail(points: TrailPoint[]): {
  gain: number | null;
  loss: number | null;
  minA: number | null;
  maxA: number | null;
} {
  let gain = 0;
  let loss = 0;
  let minA: number | null = null;
  let maxA: number | null = null;
  let last: number | null = null;
  let samples = 0;

  for (const p of filterTrailPoints(points)) {
    if (p.altitude == null || !Number.isFinite(p.altitude)) continue;
    samples += 1;
    minA = minA == null ? p.altitude : Math.min(minA, p.altitude);
    maxA = maxA == null ? p.altitude : Math.max(maxA, p.altitude);
    if (last != null) {
      const d = p.altitude - last;
      if (d > ELEV_NOISE_M) gain += d;
      else if (d < -ELEV_NOISE_M) loss += -d;
    }
    last = p.altitude;
  }

  if (samples < 2) {
    return {
      gain: null,
      loss: null,
      minA,
      maxA,
    };
  }
  return { gain, loss, minA, maxA };
}

export type TrailWalkStats = {
  distanceM: number;
  elevationGainM: number | null;
  elevationLossM: number | null;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  durationMs: number;
  pingCount: number;
};

/** Distance / elevation / duration from a breadcrumb trail. */
export function summarizeTrail(
  points: TrailPoint[],
  opts?: { startedAt?: number; now?: number }
): TrailWalkStats {
  const elev = elevationFromTrail(points);
  const now = opts?.now ?? Date.now();
  const startedAt =
    opts?.startedAt ??
    (points.length > 0 ? points[0]!.recordedAt : now);
  return {
    distanceM: trailDistance(points),
    elevationGainM: elev.gain,
    elevationLossM: elev.loss,
    minAltitudeM: elev.minA,
    maxAltitudeM: elev.maxA,
    durationMs: Math.max(0, now - startedAt),
    pingCount: points.length,
  };
}

/**
 * Live / leave-trip stats from your trail crumbs + party distances.
 */
export function buildTripSummary(opts: {
  joinedAt: number;
  now?: number;
  selfTrail: TrailPoint[];
  self: Position | null;
  buddies: Buddy[];
}): TripSummary {
  const now = opts.now ?? Date.now();
  let furthestBuddyName: string | null = null;
  let furthestBuddyM: number | null = null;

  for (const b of opts.buddies) {
    if (b.distanceM == null) continue;
    if (furthestBuddyM == null || b.distanceM > furthestBuddyM) {
      furthestBuddyM = b.distanceM;
      furthestBuddyName = b.membership.displayName;
    }
  }

  const distanceWalkedM = trailDistance(opts.selfTrail);
  const elev = elevationFromTrail(opts.selfTrail);

  // Fold current GPS altitude into min/max when the trail is thin.
  if (opts.self?.altitude != null) {
    elev.minA =
      elev.minA == null ? opts.self.altitude : Math.min(elev.minA, opts.self.altitude);
    elev.maxA =
      elev.maxA == null ? opts.self.altitude : Math.max(elev.maxA, opts.self.altitude);
  }

  const durationMs = Math.max(0, now - opts.joinedAt);
  const hours = durationMs / 3_600_000;
  const avgSpeedKmh =
    hours > 0.02 && distanceWalkedM > 20 ? distanceWalkedM / 1000 / hours : null;

  return {
    durationMs,
    distanceWalkedM,
    elevationGainM: elev.gain,
    elevationLossM: elev.loss,
    minAltitudeM: elev.minA,
    maxAltitudeM: elev.maxA,
    avgSpeedKmh,
    furthestBuddyName,
    furthestBuddyM,
    pingCount: opts.selfTrail.length,
  };
}

export function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Live activity clock: `12:04` or `1:03:22`. */
export function formatNavClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTripDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
}

export function formatElevation(m: number | null): string {
  if (m == null || !Number.isFinite(m)) return '—';
  return `${Math.round(m)} m`;
}
