/**
 * Adaptive location update interval.
 *
 * Shorter when moving fast or the nearest buddy is far; longer when stationary
 * or the party is clustered. Back off further on low battery.
 * Expedition mode forces a slow, battery-first profile.
 */

export type AdaptiveInput = {
  /** m/s — null if unknown. */
  speedMps: number | null;
  /** metres to nearest other sharing member — null if alone. */
  nearestBuddyM: number | null;
  /** 0–1 — null if unknown. */
  batteryLevel: number | null;
  /** Multi-day / low-power trip profile. */
  expeditionMode?: boolean;
};

export type AdaptiveInterval = {
  timeIntervalMs: number;
  distanceIntervalM: number;
};

const FAST_MS = 5_000;
const NORMAL_MS = 12_000;
const SLOW_MS = 45_000;
const LOW_BATTERY_MS = 90_000;
/** Expedition: ~2.5 min / 100 m — still useful for party awareness, much kinder on battery. */
const EXPEDITION_MS = 150_000;
const EXPEDITION_DISTANCE_M = 100;

/**
 * Decide how often to request fixes. Tuned for walking parties, not vehicles.
 */
export function adaptiveInterval(input: AdaptiveInput): AdaptiveInterval {
  if (input.expeditionMode) {
    let timeIntervalMs = EXPEDITION_MS;
    let distanceIntervalM = EXPEDITION_DISTANCE_M;
    // If a buddy is far and you're moving, nudge a little more often — still slow.
    const speed = input.speedMps ?? 0;
    const nearest = input.nearestBuddyM;
    if (speed >= 1.2 && nearest != null && nearest > 600) {
      timeIntervalMs = 90_000;
      distanceIntervalM = 75;
    }
    if (input.batteryLevel != null && input.batteryLevel < 0.15) {
      timeIntervalMs = Math.max(timeIntervalMs, 240_000);
      distanceIntervalM = Math.max(distanceIntervalM, 150);
    }
    return { timeIntervalMs, distanceIntervalM };
  }

  const speed = input.speedMps ?? 0;
  const nearest = input.nearestBuddyM;
  const battery = input.batteryLevel;

  let timeIntervalMs = NORMAL_MS;
  let distanceIntervalM = 15;

  if (speed >= 1.5 || (nearest != null && nearest > 400)) {
    timeIntervalMs = FAST_MS;
    distanceIntervalM = 8;
  } else if (speed < 0.4 && (nearest == null || nearest < 80)) {
    timeIntervalMs = SLOW_MS;
    distanceIntervalM = 40;
  }

  if (battery != null && battery < 0.2) {
    timeIntervalMs = Math.max(timeIntervalMs, LOW_BATTERY_MS);
    distanceIntervalM = Math.max(distanceIntervalM, 50);
  }

  return { timeIntervalMs, distanceIntervalM };
}
