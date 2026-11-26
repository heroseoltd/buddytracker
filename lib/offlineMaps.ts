/**
 * Offline map region downloads (native Mapbox only).
 * Web stub: see offlineMaps.web.ts
 */

import Mapbox from '@rnmapbox/maps';
import { Platform } from 'react-native';

import { getMapboxToken, hasMapboxToken } from '@/lib/mapbox';

export type OfflineMapsStatus = {
  supported: boolean;
  hasToken: boolean;
  packName: string | null;
  state: 'unavailable' | 'idle' | 'downloading' | 'complete' | 'error';
  percentage: number;
  error: string | null;
};

const STYLE_URL = 'mapbox://styles/mapbox/outdoors-v12';
const MIN_ZOOM = 10;
const MAX_ZOOM = 15;

type Listener = (status: OfflineMapsStatus) => void;

let current: OfflineMapsStatus = {
  supported: Platform.OS !== 'web',
  hasToken: hasMapboxToken(),
  packName: null,
  state: Platform.OS === 'web' || !hasMapboxToken() ? 'unavailable' : 'idle',
  percentage: 0,
  error: null,
};

const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l(current);
}

function setStatus(patch: Partial<OfflineMapsStatus>) {
  current = { ...current, ...patch };
  emit();
}

export function subscribeOfflineMaps(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOfflineMapsStatus(): OfflineMapsStatus {
  return current;
}

export function packNameForParty(partyId: string): string {
  return `bt-party-${partyId}`;
}

/** Expand party pins into a downloadable region (roughly a few km padding). */
export function regionBoundsFromPoints(
  points: Array<{ lat: number; lng: number }>
): { ne: [number, number]; sw: [number, number] } | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const pad = 0.04; // ~4km
  return {
    ne: [Math.max(...lngs) + pad, Math.max(...lats) + pad],
    sw: [Math.min(...lngs) - pad, Math.min(...lats) - pad],
  };
}

export async function refreshOfflinePack(partyId: string): Promise<void> {
  if (Platform.OS === 'web' || !hasMapboxToken()) {
    setStatus({
      supported: false,
      hasToken: hasMapboxToken(),
      state: 'unavailable',
      packName: null,
      percentage: 0,
      error: null,
    });
    return;
  }

  const token = getMapboxToken();
  if (token) Mapbox.setAccessToken(token);

  const name = packNameForParty(partyId);
  try {
    const packs = await Mapbox.offlineManager.getPacks();
    const pack = packs.find((p) => p.name === name);
    if (!pack) {
      setStatus({
        supported: true,
        hasToken: true,
        packName: null,
        state: 'idle',
        percentage: 0,
        error: null,
      });
      return;
    }
    const status = await pack.status();
    setStatus({
      supported: true,
      hasToken: true,
      packName: name,
      state: status.percentage >= 100 ? 'complete' : 'downloading',
      percentage: Math.round(status.percentage ?? 0),
      error: null,
    });
  } catch (e) {
    setStatus({
      supported: true,
      hasToken: true,
      packName: name,
      state: 'error',
      error: e instanceof Error ? e.message : 'Could not read offline packs',
    });
  }
}

export async function downloadOfflineRegion(
  partyId: string,
  points: Array<{ lat: number; lng: number }>
): Promise<void> {
  if (Platform.OS === 'web') {
    setStatus({
      supported: false,
      state: 'unavailable',
      error: 'Offline map packs need the native app',
    });
    return;
  }
  if (!hasMapboxToken()) {
    setStatus({ hasToken: false, state: 'unavailable', error: 'Mapbox token missing' });
    return;
  }

  const bounds = regionBoundsFromPoints(points);
  if (!bounds) {
    setStatus({ state: 'error', error: 'No positions to build a region from yet' });
    return;
  }

  const token = getMapboxToken();
  if (token) Mapbox.setAccessToken(token);

  const name = packNameForParty(partyId);

  try {
    const existing = await Mapbox.offlineManager.getPacks();
    if (existing.some((p) => p.name === name)) {
      await Mapbox.offlineManager.deletePack(name);
    }
  } catch {
    /* continue */
  }

  setStatus({
    supported: true,
    hasToken: true,
    packName: name,
    state: 'downloading',
    percentage: 0,
    error: null,
  });

  await Mapbox.offlineManager.createPack(
    {
      name,
      styleURL: STYLE_URL,
      bounds: [bounds.ne, bounds.sw],
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
    },
    (_pack, status) => {
      const pct = Math.round(status.percentage ?? 0);
      setStatus({
        packName: name,
        state: pct >= 100 ? 'complete' : 'downloading',
        percentage: pct,
        error: null,
      });
    },
    (_pack, err) => {
      setStatus({
        packName: name,
        state: 'error',
        error: err.message || 'Download failed',
      });
    }
  );
}

export async function deleteOfflineRegion(partyId: string): Promise<void> {
  if (Platform.OS === 'web' || !hasMapboxToken()) return;
  const name = packNameForParty(partyId);
  try {
    await Mapbox.offlineManager.deletePack(name);
  } catch {
    /* ignore */
  }
  setStatus({
    packName: null,
    state: 'idle',
    percentage: 0,
    error: null,
  });
}
