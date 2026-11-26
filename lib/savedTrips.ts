/**
 * Personal saved trips / routes — local library for future use.
 * Independent of the current live party overlay.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  routeDistanceM,
  routeElevationStats,
  type GpxTrack,
} from '@/lib/gpx';
import type { TrailPoint } from '@/types/party';
import type { TripSummary } from '@/lib/tripSummary';

const KEY = 'bt.savedTrips';

export type SavedTrip = {
  id: string;
  name: string;
  coordinates: [number, number][];
  elevations?: (number | null)[];
  /** Sketch taps / course stops numbered during turn-by-turn. */
  controlPoints?: [number, number][];
  distanceM: number;
  elevationGainM?: number | null;
  elevationLossM?: number | null;
  /** planned overlay vs finished walk from this device. */
  kind?: 'planned' | 'completed';
  durationMs?: number | null;
  partyName?: string | null;
  avgSpeedKmh?: number | null;
  minAltitudeM?: number | null;
  maxAltitudeM?: number | null;
  furthestBuddyName?: string | null;
  furthestBuddyM?: number | null;
  pingCount?: number | null;
  memberCount?: number | null;
  savedAt: number;
};

type Listener = () => void;
const listeners = new Set<Listener>();

let trips: SavedTrip[] = [];
let loaded = false;

function emit() {
  for (const l of listeners) l();
}

function sortTrips(list: SavedTrip[]): SavedTrip[] {
  return [...list].sort((a, b) => b.savedAt - a.savedAt);
}

async function persist(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(trips));
  } catch {
    // ignore
  }
}

export function getSavedTrips(): SavedTrip[] {
  return trips;
}

export async function loadSavedTrips(): Promise<SavedTrip[]> {
  if (loaded) return trips;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedTrip[];
      if (Array.isArray(parsed)) {
        trips = sortTrips(
          parsed
            .filter((t) => {
              if (!t || typeof t.id !== 'string' || typeof t.name !== 'string') return false;
              if (!Array.isArray(t.coordinates)) return false;
              // Completed walks can be stats-only (joined but barely moved).
              if (t.kind === 'completed') return true;
              return t.coordinates.length >= 2;
            })
            .map((t) => {
              const elevations =
                Array.isArray(t.elevations) && t.elevations.length === t.coordinates.length
                  ? t.elevations
                  : undefined;
              const elev = routeElevationStats(elevations);
              const kind: SavedTrip['kind'] =
                t.kind === 'completed' ||
                (t.kind == null && typeof t.durationMs === 'number')
                  ? 'completed'
                  : 'planned';
              return {
                ...t,
                kind,
                elevations,
                distanceM:
                  typeof t.distanceM === 'number' && Number.isFinite(t.distanceM)
                    ? t.distanceM
                    : routeDistanceM(t.coordinates),
                elevationGainM: elev?.gainM ?? t.elevationGainM ?? null,
                elevationLossM: elev?.lossM ?? t.elevationLossM ?? null,
              };
            })
        );
      }
    }
  } catch {
    trips = [];
  }
  loaded = true;
  emit();
  return trips;
}

export function subscribeSavedTrips(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function saveTripFromTrack(
  track: GpxTrack,
  opts?: { name?: string }
): Promise<SavedTrip> {
  await loadSavedTrips();
  const distance = routeDistanceM(track.coordinates);
  const elevations =
    track.elevations && track.elevations.length === track.coordinates.length
      ? track.elevations.map((e) => (e != null && Number.isFinite(e) ? e : null))
      : undefined;
  const elev = routeElevationStats(elevations);
  const name = (opts?.name?.trim() || track.name).slice(0, 80) || 'Planned route';
  const saved: SavedTrip = {
    id: `trip-${Date.now()}`,
    name,
    coordinates: track.coordinates.map((c) => [c[0], c[1]] as [number, number]),
    elevations,
    controlPoints:
      track.controlPoints && track.controlPoints.length >= 2
        ? track.controlPoints.map((c) => [c[0], c[1]] as [number, number])
        : undefined,
    distanceM: distance,
    elevationGainM: elev?.gainM ?? null,
    elevationLossM: elev?.lossM ?? null,
    kind: 'planned',
    savedAt: Date.now(),
  };
  // Keep older trips with the same name — rename is explicit.
  trips = sortTrips([saved, ...trips]);
  await persist();
  emit();
  return saved;
}

/** Rename a saved trip (planned or completed). */
export async function renameSavedTrip(id: string, name: string): Promise<SavedTrip | null> {
  const next = name.trim().slice(0, 80);
  if (!next) throw new Error('Name required');
  await loadSavedTrips();
  if (!trips.some((t) => t.id === id)) return null;
  trips = sortTrips(trips.map((t) => (t.id === id ? { ...t, name: next } : t)));
  await persist();
  emit();
  return trips.find((t) => t.id === id) ?? null;
}

/** Replace geometry (and optional name) of an existing planned/saved trip. */
export async function updateSavedTrip(
  id: string,
  patch: {
    name?: string;
    coordinates: [number, number][];
    elevations?: (number | null)[];
    controlPoints?: [number, number][];
  }
): Promise<SavedTrip | null> {
  await loadSavedTrips();
  const existing = trips.find((t) => t.id === id);
  if (!existing) return null;
  if (patch.coordinates.length < 2) throw new Error('Need at least two points');

  const name = (patch.name?.trim() || existing.name).slice(0, 80);
  const elevations =
    patch.elevations && patch.elevations.length === patch.coordinates.length
      ? patch.elevations.map((e) => (e != null && Number.isFinite(e) ? e : null))
      : undefined;
  const elev = routeElevationStats(elevations);
  const updated: SavedTrip = {
    ...existing,
    name,
    coordinates: patch.coordinates.map((c) => [c[0], c[1]] as [number, number]),
    elevations,
    controlPoints:
      patch.controlPoints && patch.controlPoints.length >= 2
        ? patch.controlPoints.map((c) => [c[0], c[1]] as [number, number])
        : existing.controlPoints,
    distanceM: routeDistanceM(patch.coordinates),
    elevationGainM: elev?.gainM ?? null,
    elevationLossM: elev?.lossM ?? null,
    savedAt: Date.now(),
  };
  trips = sortTrips(trips.map((t) => (t.id === id ? updated : t)));
  await persist();
  emit();
  return updated;
}

export function getPlannedTrips(): SavedTrip[] {
  return trips.filter((t) => t.kind !== 'completed');
}

export function getCompletedTrips(): SavedTrip[] {
  return trips.filter((t) => t.kind === 'completed');
}

/**
 * Save your recorded trail as a completed trip.
 * Always writes a row — even a short / indoor join keeps duration + party stats.
 */
export async function saveCompletedTrip(opts: {
  name: string;
  points: TrailPoint[];
  summary?: TripSummary | null;
  partyName?: string | null;
  memberCount?: number | null;
}): Promise<SavedTrip> {
  await loadSavedTrips();

  const coordinates = opts.points.map((p) => [p.lng, p.lat] as [number, number]);
  const elevations = opts.points.map((p) =>
    p.altitude != null && Number.isFinite(p.altitude) ? p.altitude : null
  );
  const anyEle = elevations.some((e) => e != null);
  const elev = routeElevationStats(anyEle ? elevations : undefined);
  const summary = opts.summary;
  const distance =
    summary?.distanceWalkedM && summary.distanceWalkedM > 0
      ? summary.distanceWalkedM
      : coordinates.length >= 2
        ? routeDistanceM(coordinates)
        : 0;

  const stamp = new Date().toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  const saved: SavedTrip = {
    id: `trip-${Date.now()}`,
    name: (opts.name.trim() || `Walk · ${stamp}`).slice(0, 80),
    coordinates,
    elevations: anyEle ? elevations : undefined,
    distanceM: distance,
    elevationGainM: elev?.gainM ?? summary?.elevationGainM ?? null,
    elevationLossM: elev?.lossM ?? summary?.elevationLossM ?? null,
    kind: 'completed',
    durationMs: summary?.durationMs ?? null,
    partyName: opts.partyName ?? null,
    avgSpeedKmh: summary?.avgSpeedKmh ?? null,
    minAltitudeM: summary?.minAltitudeM ?? elev?.minM ?? null,
    maxAltitudeM: summary?.maxAltitudeM ?? elev?.maxM ?? null,
    furthestBuddyName: summary?.furthestBuddyName ?? null,
    furthestBuddyM: summary?.furthestBuddyM ?? null,
    pingCount: summary?.pingCount ?? coordinates.length,
    memberCount: opts.memberCount ?? null,
    savedAt: Date.now(),
  };
  trips = sortTrips([saved, ...trips]);
  await persist();
  emit();
  return saved;
}

export async function removeSavedTrip(id: string): Promise<void> {
  await loadSavedTrips();
  trips = trips.filter((t) => t.id !== id);
  await persist();
  emit();
}

export function savedTripToTrack(trip: SavedTrip): GpxTrack {
  return {
    id: `gpx-${Date.now()}`,
    name: trip.name,
    coordinates: trip.coordinates,
    elevations:
      trip.elevations && trip.elevations.length === trip.coordinates.length
        ? trip.elevations
        : undefined,
    controlPoints:
      trip.controlPoints && trip.controlPoints.length >= 2 ? trip.controlPoints : undefined,
  };
}
