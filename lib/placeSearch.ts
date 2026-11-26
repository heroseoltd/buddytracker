/**
 * Find a place to plan around: a summit, tarn, car park, pub, village or
 * postcode.
 *
 * Uses Photon, a free OpenStreetMap search run by Komoot, because it knows
 * hills. Mapbox's geocoder (already paid for) answers "Helvellyn" with a
 * street in Keswick, so it is only the fallback for when Photon is down.
 * Only the typed text and a rough map centre are sent.
 */

export type PlaceResult = {
  id: string;
  name: string;
  /** Plain-words type, e.g. "Summit", "Car park". */
  kind: string;
  /** Where it is, e.g. "Cumberland, England". */
  detail: string;
  lat: number;
  lng: number;
  /** Map zoom that suits it: a town wants a wider view than a car park. */
  zoom: number;
};

type Near = { lat: number; lng: number };

const KIND: Record<string, { label: string; rank: number; zoom: number }> = {
  'natural=peak': { label: 'Summit', rank: 6, zoom: 14 },
  'natural=saddle': { label: 'Col', rank: 5, zoom: 14 },
  'natural=water': { label: 'Lake or tarn', rank: 5, zoom: 14 },
  'natural=ridge': { label: 'Ridge', rank: 5, zoom: 13.5 },
  'natural=valley': { label: 'Valley', rank: 4, zoom: 12.5 },
  'natural=mountain_range': { label: 'Mountains', rank: 3, zoom: 11 },
  'natural=wood': { label: 'Wood', rank: 2, zoom: 14 },
  'waterway=waterfall': { label: 'Waterfall', rank: 5, zoom: 15 },
  'amenity=parking': { label: 'Car park', rank: 5, zoom: 15.5 },
  'amenity=pub': { label: 'Pub', rank: 3, zoom: 15.5 },
  'amenity=cafe': { label: 'Café', rank: 2, zoom: 15.5 },
  'tourism=viewpoint': { label: 'Viewpoint', rank: 4, zoom: 14.5 },
  'tourism=alpine_hut': { label: 'Hut', rank: 4, zoom: 15 },
  'tourism=wilderness_hut': { label: 'Bothy', rank: 4, zoom: 15 },
  'tourism=camp_site': { label: 'Campsite', rank: 3, zoom: 15 },
  'tourism=hostel': { label: 'Hostel', rank: 3, zoom: 15.5 },
  'tourism=hotel': { label: 'Hotel', rank: 2, zoom: 15.5 },
  'tourism=attraction': { label: 'Attraction', rank: 3, zoom: 14.5 },
  'place=city': { label: 'City', rank: 4, zoom: 11.5 },
  'place=town': { label: 'Town', rank: 5, zoom: 13 },
  'place=village': { label: 'Village', rank: 5, zoom: 14 },
  'place=hamlet': { label: 'Hamlet', rank: 4, zoom: 14.5 },
  'place=locality': { label: 'Place', rank: 4, zoom: 14 },
  'place=postcode': { label: 'Postcode', rank: 6, zoom: 15 },
  'railway=station': { label: 'Station', rank: 4, zoom: 15 },
  'leisure=nature_reserve': { label: 'Nature reserve', rank: 3, zoom: 12.5 },
  'boundary=national_park': { label: 'National park', rank: 3, zoom: 10 },
};

function kindFor(key: string, value: string): { label: string; rank: number; zoom: number } {
  const exact = KIND[`${key}=${value}`];
  if (exact) return exact;
  // Houses and streets that happen to share a hill's name go to the bottom.
  if (key === 'building' || value === 'house') return { label: 'Building', rank: -4, zoom: 16 };
  if (key === 'highway') return { label: 'Road', rank: -2, zoom: 15.5 };
  if (key === 'natural') return { label: 'Natural feature', rank: 3, zoom: 14 };
  if (key === 'place') return { label: 'Place', rank: 3, zoom: 14 };
  if (key === 'tourism' || key === 'amenity' || key === 'leisure') {
    return { label: 'Place', rank: 1, zoom: 15 };
  }
  return { label: 'Place', rank: 0, zoom: 14.5 };
}

type PhotonFeature = {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
};

/** Turn a Photon response into results, best for a walker first. */
export function parsePhoton(body: unknown, limit = 6): PlaceResult[] {
  const features = (body as { features?: PhotonFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const scored: { place: PlaceResult; score: number; rank: number }[] = [];
  const seen = new Set<string>();
  features.forEach((f, i) => {
    const coords = f.geometry?.coordinates;
    const p = f.properties ?? {};
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!name || !Array.isArray(coords)) return;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const kind = kindFor(String(p.osm_key ?? ''), String(p.osm_value ?? ''));
    const detail = [p.city, p.county, p.state, p.country]
      .filter((x): x is string => typeof x === 'string' && x.length > 0 && x !== name)
      .slice(0, 2)
      .join(', ');
    // The same summit is often mapped twice (peak + viewpoint): keep one.
    const dedupe = `${name.toLowerCase()}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    scored.push({
      place: {
        id: `${String(p.osm_type ?? 'x')}${String(p.osm_id ?? i)}`,
        name,
        kind: kind.label,
        detail,
        lat,
        lng,
        zoom: kind.zoom,
      },
      // Photon's own order is by relevance and nearness; nudge, don't override.
      score: kind.rank * 1.5 - i,
      rank: kind.rank,
    });
  });
  // Houses and streets only earn a place when there is little else to show.
  const useful = scored.filter((s) => s.rank >= 0);
  return (useful.length >= 2 ? useful : scored)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.place);
}

/** "54.4542, -3.2115" typed straight in. */
export function parseLatLng(query: string): PlaceResult | null {
  const m = query.trim().match(/^(-?\d{1,2}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return {
    id: `ll:${lat},${lng}`,
    name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    kind: 'Coordinates',
    detail: '',
    lat,
    lng,
    zoom: 15,
  };
}

type MapboxFeature = {
  id?: string;
  geometry?: { coordinates?: unknown };
  properties?: { name?: string; place_formatted?: string; feature_type?: string };
};

export function parseMapboxGeocode(body: unknown, limit = 6): PlaceResult[] {
  const features = (body as { features?: MapboxFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: PlaceResult[] = [];
  features.forEach((f, i) => {
    const coords = f.geometry?.coordinates;
    const name = f.properties?.name?.trim();
    if (!name || !Array.isArray(coords)) return;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const type = f.properties?.feature_type ?? '';
    out.push({
      id: f.id ?? `mb${i}`,
      name,
      kind:
        type === 'postcode'
          ? 'Postcode'
          : type === 'place' || type === 'locality'
            ? 'Town or village'
            : type === 'street' || type === 'address'
              ? 'Road'
              : 'Place',
      detail: f.properties?.place_formatted ?? '',
      lat,
      lng,
      zoom: type === 'place' ? 13 : 15,
    });
  });
  return out.slice(0, limit);
}

async function getJson(url: string, signal?: AbortSignal, timeoutMs = 6000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`search ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Search for a place. Resolves to [] when nothing matches; rejects only when
 * the request was aborted or every source failed (so the UI can say "no
 * connection" rather than "no results").
 */
export async function searchPlaces(
  query: string,
  near?: Near | null,
  signal?: AbortSignal
): Promise<PlaceResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const typed = parseLatLng(q);
  if (typed) return [typed];

  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lng.toFixed(3)}` : '';
  try {
    const body = await getJson(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lang=en${bias}`,
      signal
    );
    return parsePhoton(body);
  } catch (e) {
    if (signal?.aborted) throw e;
  }

  const { getMapboxToken } = await import('./mapbox.ts');
  const token = getMapboxToken();
  if (!token) throw new Error('search unavailable');
  const prox = near ? `&proximity=${near.lng.toFixed(3)},${near.lat.toFixed(3)}` : '';
  const body = await getJson(
    `https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(q)}&limit=6${prox}` +
      `&access_token=${encodeURIComponent(token)}`,
    signal
  );
  return parseMapboxGeocode(body);
}
