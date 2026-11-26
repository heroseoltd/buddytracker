/**
 * Web: Mapbox GL JS has no parity with @rnmapbox/maps offline packs.
 * Export the same surface as lib/offlineMaps.ts with supported: false.
 */

export type OfflineMapsStatus = {
  supported: boolean;
  hasToken: boolean;
  packName: string | null;
  state: 'unavailable' | 'idle' | 'downloading' | 'complete' | 'error';
  percentage: number;
  error: string | null;
};

const status: OfflineMapsStatus = {
  supported: false,
  hasToken: false,
  packName: null,
  state: 'unavailable',
  percentage: 0,
  error: null,
};

export function subscribeOfflineMaps(_listener: (s: OfflineMapsStatus) => void): () => void {
  return () => {};
}

export function getOfflineMapsStatus(): OfflineMapsStatus {
  return status;
}

export function packNameForParty(partyId: string): string {
  return `bt-party-${partyId}`;
}

export function regionBoundsFromPoints(
  points: Array<{ lat: number; lng: number }>
): { ne: [number, number]; sw: [number, number] } | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const pad = 0.04;
  return {
    ne: [Math.max(...lngs) + pad, Math.max(...lats) + pad],
    sw: [Math.min(...lngs) - pad, Math.min(...lats) - pad],
  };
}

export async function refreshOfflinePack(_partyId: string): Promise<void> {}

export async function downloadOfflineRegion(
  _partyId: string,
  _points: Array<{ lat: number; lng: number }>
): Promise<void> {
  throw new Error('Offline map packs need the native Trailmates app');
}

export async function deleteOfflineRegion(_partyId: string): Promise<void> {}
