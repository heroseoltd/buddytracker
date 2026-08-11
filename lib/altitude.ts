/**
 * Altitude difference between two people.
 *
 * A barometer measures *pressure*, not altitude. Converting a single reading to
 * an absolute height needs a sea-level reference you don't have without a
 * weather API call.
 *
 * But the number users actually want — how far above or below me is Jamie — falls
 * straight out of the pressure *difference*, with no reference at all, as long as
 * both people are in the same air mass. Two people on the same hill are.
 */

import type { Position } from '@/types/party';

/**
 * Metres per hectopascal near sea level.
 *
 * From the hypsometric relation dh = -(R·T)/(g·p) · dp. At T≈288K and
 * p≈1013hPa that is ~8.4 m/hPa; it grows with altitude as pressure falls. A
 * single constant is well within the error a walker cares about over the few
 * hundred metres a party spans vertically.
 */
export const METRES_PER_HPA = 8.3;

export type AltitudeDelta = {
  /** Metres. Positive means the other person is above you. Null when unknown. */
  deltaM: number | null;
  confidence: 'barometric' | 'gps' | 'none';
};

/**
 * Prefers the pressure differential and falls back to GPS altitude.
 *
 * The confidence value is not decoration: GPS altitude is routinely wrong by
 * 10–30m, so the UI rounds it hard and marks it, rather than presenting it with
 * the same authority as a barometric reading.
 */
export function altitudeDelta(self: Position | null, other: Position | null): AltitudeDelta {
  if (!self || !other) return { deltaM: null, confidence: 'none' };

  if (self.pressureHpa != null && other.pressureHpa != null) {
    // Lower pressure means higher up, hence self − other.
    return {
      deltaM: (self.pressureHpa - other.pressureHpa) * METRES_PER_HPA,
      confidence: 'barometric',
    };
  }

  if (self.altitude != null && other.altitude != null) {
    return { deltaM: other.altitude - self.altitude, confidence: 'gps' };
  }

  return { deltaM: null, confidence: 'none' };
}

/**
 * GPS-derived figures are rounded to 10m so they don't imply precision the
 * source cannot support.
 */
export function formatAltitudeDelta(delta: AltitudeDelta): string {
  const { deltaM, confidence } = delta;
  if (deltaM == null || confidence === 'none') return '—';

  const rounded = confidence === 'gps' ? Math.round(deltaM / 10) * 10 : Math.round(deltaM);

  if (rounded === 0) return 'level';
  const sign = rounded > 0 ? '+' : '−';
  return `${sign}${Math.abs(rounded)}m`;
}

/** "45m above you" / "level with you" — for the detail screen. */
export function describeAltitudeDelta(delta: AltitudeDelta): string {
  const { deltaM, confidence } = delta;
  if (deltaM == null || confidence === 'none') return 'Altitude unknown';

  const rounded = confidence === 'gps' ? Math.round(deltaM / 10) * 10 : Math.round(deltaM);
  if (rounded === 0) return 'Level with you';
  return `${Math.abs(rounded)}m ${rounded > 0 ? 'above' : 'below'} you`;
}
