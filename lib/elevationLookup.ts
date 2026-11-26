/**
 * Lookup terrain elevation (metres ASL) for route coordinates.
 * Uses Open-Meteo (no key) — good enough for planning ascent estimates.
 */

const MAX_POINTS = 100;

/**
 * Returns elevations aligned 1:1 with input coordinates, or null on failure.
 */
export async function lookupElevations(
  coordinates: [number, number][]
): Promise<(number | null)[] | null> {
  if (coordinates.length === 0) return [];
  if (coordinates.length === 1) {
    const one = await fetchBatch(coordinates);
    return one;
  }

  const samples = thin(coordinates, MAX_POINTS);
  const sampleElev = await fetchBatch(samples.points);
  if (!sampleElev) return null;

  // Map thinned samples back onto every input index via nearest sample.
  const out: (number | null)[] = coordinates.map(() => null);
  for (let i = 0; i < samples.indices.length; i++) {
    out[samples.indices[i]] = sampleElev[i];
  }
  // Fill gaps by linear interpolation along index (fine for hiking spacing).
  let prevI = -1;
  for (let i = 0; i < out.length; i++) {
    if (out[i] == null) continue;
    if (prevI >= 0 && i - prevI > 1) {
      const a = out[prevI]!;
      const b = out[i]!;
      for (let j = prevI + 1; j < i; j++) {
        const t = (j - prevI) / (i - prevI);
        out[j] = a + (b - a) * t;
      }
    }
    prevI = i;
  }
  // Leading / trailing nulls: copy nearest known.
  let first = out.findIndex((e) => e != null);
  if (first < 0) return null;
  for (let i = 0; i < first; i++) out[i] = out[first];
  let last = out.length - 1;
  while (last >= 0 && out[last] == null) last -= 1;
  for (let i = last + 1; i < out.length; i++) out[i] = out[last];

  return out;
}

async function fetchBatch(
  coordinates: [number, number][]
): Promise<(number | null)[] | null> {
  if (coordinates.length === 0) return [];
  const lats = coordinates.map(([, lat]) => lat.toFixed(5)).join(',');
  const lngs = coordinates.map(([lng]) => lng.toFixed(5)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const body = (await res.json()) as { elevation?: unknown };
    if (!Array.isArray(body.elevation) || body.elevation.length !== coordinates.length) {
      return null;
    }
    return body.elevation.map((v) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    });
  } catch {
    return null;
  }
}

function thin(
  coords: [number, number][],
  max: number
): { points: [number, number][]; indices: number[] } {
  if (coords.length <= max) {
    return {
      points: coords,
      indices: coords.map((_, i) => i),
    };
  }
  const points: [number, number][] = [];
  const indices: number[] = [];
  const step = (coords.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) {
    const idx = Math.min(Math.round(i * step), coords.length - 1);
    points.push(coords[idx]);
    indices.push(idx);
  }
  return { points, indices };
}
