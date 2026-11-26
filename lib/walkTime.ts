/**
 * How long a walk should take — Naismith's rule with a descent correction.
 *
 * Naismith alone (flat speed plus time for climbing) treats descent as free,
 * which is optimistic on steep ground where people slow down going down too.
 */

export type WalkPace = 'relaxed' | 'steady' | 'brisk';

const FLAT_KMH: Record<WalkPace, number> = {
  relaxed: 4,
  steady: 5,
  brisk: 6,
};

const ASCENT_M_PER_MIN = 10;
const DESCENT_M_PER_MIN = 30;

/** A usable height gain/loss in metres; anything else counts as none. */
const usableM = (m: number | null | undefined): number =>
  typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : 0;

/** Estimated walking time in whole minutes; 0 when there is no usable distance. */
export function estimateWalkMinutes(input: {
  distanceM: number;
  ascentM?: number | null;
  descentM?: number | null;
  pace?: WalkPace;
}): number {
  const { distanceM } = input;
  if (!Number.isFinite(distanceM) || distanceM <= 0) return 0;

  // An unknown pace (e.g. a stale persisted setting) falls back to steady.
  const kmh = FLAT_KMH[input.pace ?? 'steady'] ?? FLAT_KMH.steady;

  const flat = (distanceM / 1000 / kmh) * 60;
  const up = usableM(input.ascentM) / ASCENT_M_PER_MIN;
  const down = usableM(input.descentM) / DESCENT_M_PER_MIN;

  return Math.round(flat + up + down);
}

/**
 * `45 min`, `1 h`, `2 h 15 min`.
 *
 * Over an hour it rounds to the nearest 5 minutes: the estimate is nowhere near
 * minute-accurate at that length, and "2 h 13 min" would claim that it is.
 */
export function formatWalkTime(minutes: number): string {
  if (!Number.isFinite(minutes)) return '—';

  let whole = Math.round(minutes);
  if (whole <= 0) return '—';
  if (whole < 60) return `${whole} min`;

  whole = Math.round(whole / 5) * 5;
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
