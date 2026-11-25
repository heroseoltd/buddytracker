import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { destinationPoint } from './bearing.ts';

const STORAGE_KEY = 'bt.mapStyle';

export type MapBasemap = 'outdoors' | 'satellite' | 'hybrid';

export type MapStyleState = {
  basemap: MapBasemap;
  terrain3d: boolean;
  /** OSM footpaths / tracks overlay. */
  paths: boolean;
  /** Contours + walk-zoom forest cover (AllTrails-like topo). */
  topo: boolean;
};

export const BASEMAP_STYLE_URL: Record<MapBasemap, string> = {
  outdoors: 'mapbox://styles/mapbox/outdoors-v12',
  satellite: 'mapbox://styles/mapbox/satellite-v9',
  hybrid: 'mapbox://styles/mapbox/satellite-streets-v12',
};

export const BASEMAP_LABEL: Record<MapBasemap, string> = {
  outdoors: 'Trailmates',
  satellite: 'Satellite',
  hybrid: 'Hybrid',
};

export const TERRAIN_PITCH = 68;
/** Plan / inspect 3D: steep enough to read relief, shallow enough to keep the route on screen. */
export const INSPECT_PITCH = 52;
export const INSPECT_PITCH_MIN = 28;
export const INSPECT_PITCH_MAX = 75;
export const INSPECT_HEADING_STEP = 45;
export const INSPECT_PITCH_STEP = 12;
/** Strong enough to read a ridge; much higher looks fake. */
export const TERRAIN_EXAGGERATION = 1.9;
/** Walk-follow default: street-close so the next 80–120 m of path fills the view. */
export const TERRAIN_ZOOM = 17.2;
/** 2D follow sits a touch further out than 3D (no pitch to fill the screen). */
export const FOLLOW_ZOOM_2D = 16.8;
export const TERRAIN_ZOOM_MIN = 13;
export const TERRAIN_ZOOM_MAX = 19;
/** Camera looks this far ahead so you sit in the lower third, AllTrails-style. */
export const TERRAIN_AHEAD_M = 80;
export const MAPBOX_DEM_URL = 'mapbox://mapbox.mapbox-terrain-dem-v1';

export function clampTerrainZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return TERRAIN_ZOOM;
  return Math.min(TERRAIN_ZOOM_MAX, Math.max(TERRAIN_ZOOM_MIN, zoom));
}

/** Plan 3D can sit further out than nav so a whole sketch stays in view. */
export function clampInspectZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 14;
  return Math.min(TERRAIN_ZOOM_MAX, Math.max(11, zoom));
}

export function wrapHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const n = deg % 360;
  return n < 0 ? n + 360 : n;
}

export function clampInspectPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return INSPECT_PITCH;
  return Math.min(INSPECT_PITCH_MAX, Math.max(INSPECT_PITCH_MIN, pitch));
}

/** Look further ahead when zoomed out so the puck stays in the lower third. */
export function terrainAheadM(zoom: number): number {
  const z = clampTerrainZoom(zoom);
  return Math.max(40, Math.round(TERRAIN_AHEAD_M + (TERRAIN_ZOOM - z) * 45));
}

const DEFAULT: MapStyleState = {
  basemap: 'outdoors',
  terrain3d: false,
  paths: true,
  topo: true,
};

type Listener = () => void;
const listeners = new Set<Listener>();

let current: MapStyleState = { ...DEFAULT };
let loaded = false;

function emit() {
  for (const l of listeners) l();
}

function isBasemap(v: unknown): v is MapBasemap {
  return v === 'outdoors' || v === 'satellite' || v === 'hybrid';
}

export function getMapStyle(): MapStyleState {
  return current;
}

export function styleURLFor(basemap: MapBasemap): string {
  return BASEMAP_STYLE_URL[basemap];
}

/** Ego 3D camera: heading-up, pitched, looking ahead of the pin. */
export function terrainLookAt(
  self: {
    lat: number;
    lng: number;
    heading?: number | null;
  },
  opts?: { zoom?: number }
): {
  lat: number;
  lng: number;
  heading?: number;
  zoom: number;
  pitch: number;
} {
  const zoom = clampTerrainZoom(opts?.zoom ?? TERRAIN_ZOOM);
  const heading =
    self.heading != null && Number.isFinite(self.heading) && self.heading >= 0
      ? self.heading
      : undefined;
  const ahead =
    heading != null
      ? destinationPoint({ lat: self.lat, lng: self.lng }, heading, terrainAheadM(zoom))
      : { lat: self.lat, lng: self.lng };
  return {
    lat: ahead.lat,
    lng: ahead.lng,
    heading,
    zoom,
    pitch: TERRAIN_PITCH,
  };
}

export function subscribeMapStyle(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMapStyle(): MapStyleState {
  return useSyncExternalStore(subscribeMapStyle, getMapStyle, getMapStyle);
}

export async function loadMapStyle(): Promise<void> {
  if (loaded) return;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MapStyleState>;
      current = {
        basemap: isBasemap(parsed.basemap) ? parsed.basemap : DEFAULT.basemap,
        terrain3d: parsed.terrain3d === true,
        paths: parsed.paths !== false,
        topo: parsed.topo !== false,
      };
    }
  } catch {
    current = { ...DEFAULT };
  }
  loaded = true;
  emit();
}

async function persist(): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore
  }
}

export async function setMapBasemap(basemap: MapBasemap): Promise<void> {
  if (current.basemap === basemap) return;
  current = { ...current, basemap };
  emit();
  await persist();
}

export async function setMapTerrain3d(terrain3d: boolean): Promise<void> {
  if (current.terrain3d === terrain3d) return;
  current = { ...current, terrain3d };
  emit();
  await persist();
}

export async function setMapPaths(paths: boolean): Promise<void> {
  if (current.paths === paths) return;
  current = { ...current, paths };
  emit();
  await persist();
}

export async function setMapTopo(topo: boolean): Promise<void> {
  if (current.topo === topo) return;
  current = { ...current, topo };
  emit();
  await persist();
}
