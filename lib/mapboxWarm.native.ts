/**
 * Warm the Mapbox native SDK as early as possible so the first MapView
 * doesn't pay token + style bootstrap cost on the critical path.
 */

import Mapbox from '@rnmapbox/maps';

import { getMapboxToken } from '@/lib/mapbox';

let warmed = false;

export function warmMapbox(): void {
  if (warmed) return;
  const token = getMapboxToken();
  if (!token) return;
  try {
    Mapbox.setAccessToken(token);
    warmed = true;
  } catch (e) {
    console.warn('Mapbox warm failed', e);
  }
}
