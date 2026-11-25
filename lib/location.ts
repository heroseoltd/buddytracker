/**
 * Foreground location sharing via expo-location.
 *
 * Writes go through ingestSelfFix → durable queue. Prefer background updates
 * when available (lib/backgroundLocation.ts); this path covers when-in-use only.
 */

import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { Platform } from 'react-native';

import { adaptiveInterval } from '@/lib/adaptiveInterval';
import {
  getLatestPressureHpa,
  startBarometer,
  stopBarometer,
} from '@/lib/barometer';
import { distanceM } from '@/lib/bearing';
import { loadLastKnownFix } from '@/lib/lastKnownLocation';
import { getExpeditionMode } from '@/lib/preferences';
import { getState, ingestSelfFix, seedSelfPositionFromCache, setDeviceGpsActive } from '@/lib/store';

let subscription: Location.LocationSubscription | null = null;
let webWatchId: number | null = null;
/** Higher-rate / High accuracy while following a GPX route. */
let navigationGpsMode = false;
let resumeBusy = false;

export function isNavigationGpsMode(): boolean {
  return navigationGpsMode;
}

export type LocationStartResult =
  | { ok: true }
  | { ok: false; reason: 'web' | 'denied' | 'unavailable' };

async function readBatteryLevel(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (level < 0 || !Number.isFinite(level)) return null;
    return level;
  } catch {
    return null;
  }
}

function nearestBuddyMetres(): number | null {
  const { selfId, positions, memberships } = getState();
  const self = positions[selfId];
  if (!self) return null;
  let best: number | null = null;
  for (const m of memberships) {
    if (m.userId === selfId || m.leftAt != null || !m.isSharing) continue;
    const pos = positions[m.userId];
    if (!pos) continue;
    const d = distanceM(self, pos);
    if (best == null || d < best) best = d;
  }
  return best;
}

export async function startForegroundLocation(): Promise<LocationStartResult> {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return { ok: false, reason: 'unavailable' };
    }

    await stopForegroundLocation();
    setDeviceGpsActive(true);

    const publish = (pos: GeolocationPosition) => {
      void ingestSelfFix({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        altitude: pos.coords.altitude,
        altitudeSource: 'gps',
        pressureHpa: null,
        accuracy: pos.coords.accuracy,
        heading:
          pos.coords.heading != null && pos.coords.heading >= 0
            ? pos.coords.heading
            : null,
        speed: pos.coords.speed != null && pos.coords.speed >= 0 ? pos.coords.speed : null,
        batteryLevel: null,
        recordedAt: pos.timestamp,
      });
    };

    const expedition = getExpeditionMode();
    navigator.geolocation.getCurrentPosition(publish, () => undefined, {
      enableHighAccuracy: !expedition,
      maximumAge: expedition ? 60_000 : 5_000,
    });
    const watchId = navigator.geolocation.watchPosition(publish, () => undefined, {
      enableHighAccuracy: !expedition,
      maximumAge: expedition ? 60_000 : 5_000,
    });
    webWatchId = watchId;
    return { ok: true };
  }

  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    return { ok: false, reason: 'denied' };
  }

  await stopForegroundLocation();
  await startBarometer();

  // Paint the map immediately from cache / OS last-known while a fresh lock runs.
  const cached = await loadLastKnownFix();
  if (cached) {
    seedSelfPositionFromCache(cached);
  }
  try {
    const last = await Location.getLastKnownPositionAsync();
    if (last) {
      seedSelfPositionFromCache({
        lat: last.coords.latitude,
        lng: last.coords.longitude,
        altitude: last.coords.altitude,
        accuracy: last.coords.accuracy,
        heading:
          last.coords.heading != null && last.coords.heading >= 0
            ? last.coords.heading
            : null,
        recordedAt: last.timestamp,
      });
    }
  } catch {
    // ignore
  }

  const self = getState().positions[getState().selfId];
  const batteryLevel = await readBatteryLevel();
  const expedition = getExpeditionMode();
  const adaptive = adaptiveInterval({
    speedMps: self?.speed ?? null,
    nearestBuddyM: nearestBuddyMetres(),
    batteryLevel,
    expeditionMode: expedition,
  });
  // Route-follow wins over expedition — navigating needs a fresh fix.
  const timeIntervalMs = navigationGpsMode ? 2_000 : adaptive.timeIntervalMs;
  const distanceIntervalM = navigationGpsMode ? 3 : adaptive.distanceIntervalM;
  const accuracy = navigationGpsMode
    ? Location.Accuracy.High
    : expedition
      ? Location.Accuracy.Low
      : Location.Accuracy.Balanced;

  subscription = await Location.watchPositionAsync(
    {
      accuracy,
      timeInterval: timeIntervalMs,
      distanceInterval: distanceIntervalM,
    },
    (loc) => {
      void (async () => {
        const pressureHpa = getLatestPressureHpa();
        const battery = await readBatteryLevel();
        void ingestSelfFix({
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
          altitude: loc.coords.altitude,
          altitudeSource: pressureHpa != null ? 'barometer' : 'gps',
          pressureHpa,
          accuracy: loc.coords.accuracy,
          heading:
            loc.coords.heading != null && loc.coords.heading >= 0
              ? loc.coords.heading
              : null,
          speed:
            loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null,
          batteryLevel: battery,
          recordedAt: loc.timestamp,
        });
      })();
    }
  );

  // Prefer a quick first lock over High — High can sit for many seconds indoors.
  try {
    const current = await Location.getCurrentPositionAsync({
      accuracy: expedition ? Location.Accuracy.Low : Location.Accuracy.Balanced,
    });
    const pressureHpa = getLatestPressureHpa();
    const battery = await readBatteryLevel();
    await ingestSelfFix({
      lat: current.coords.latitude,
      lng: current.coords.longitude,
      altitude: current.coords.altitude,
      altitudeSource: pressureHpa != null ? 'barometer' : 'gps',
      pressureHpa,
      accuracy: current.coords.accuracy,
      heading:
        current.coords.heading != null && current.coords.heading >= 0
          ? current.coords.heading
          : null,
      speed:
        current.coords.speed != null && current.coords.speed >= 0
          ? current.coords.speed
          : null,
      batteryLevel: battery,
      recordedAt: current.timestamp,
    });
  } catch (e) {
    console.warn('initial GPS fix failed', e instanceof Error ? e.message : e);
  }

  setDeviceGpsActive(true);
  return { ok: true };
}

export async function stopForegroundLocation(): Promise<void> {
  if (subscription) {
    subscription.remove();
    subscription = null;
  }
  if (webWatchId != null && typeof navigator !== 'undefined' && navigator.geolocation) {
    navigator.geolocation.clearWatch(webWatchId);
    webWatchId = null;
  }

  let bgRunning = false;
  if (Platform.OS !== 'web') {
    try {
      const { BACKGROUND_LOCATION_TASK } = await import('@/lib/backgroundLocation');
      bgRunning = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    } catch {
      /* ignore */
    }
  }
  if (!bgRunning) {
    await stopBarometer();
    setDeviceGpsActive(false);
  }
}

/**
 * While following a GPX route, bump GPS to High + ~2s / 3m so off-course
 * distance isn't limited by the party-sharing adaptive interval.
 */
export async function setNavigationGpsMode(enabled: boolean): Promise<void> {
  if (navigationGpsMode === enabled) return;
  navigationGpsMode = enabled;
  try {
    await resumeLocationTracking();
  } catch (e) {
    console.warn('nav GPS mode restart failed', e instanceof Error ? e.message : e);
  }
}

/**
 * Screen-on recovery: keep a foreground watch *and* the background task.
 * Previously we started one or the other, so a "successful" background start
 * left us with no watch — and when the OS paused that task, unlocking the
 * phone never asked GPS for a fresh fix.
 */
export async function resumeLocationTracking(): Promise<void> {
  if (resumeBusy) return;
  resumeBusy = true;
  try {
    if (Platform.OS === 'web') {
      await startForegroundLocation();
      return;
    }
    try {
      const { isOnTrip } = await import('@/lib/store');
      const onTrip = isOnTrip() || navigationGpsMode;
      const { startBackgroundLocation, stopBackgroundLocationUpdates } = await import(
        '@/lib/backgroundLocation'
      );
      if (onTrip) {
        await startBackgroundLocation();
      } else {
        await stopBackgroundLocationUpdates();
      }
    } catch (e) {
      console.warn('background location resume failed', e);
    }
    await startForegroundLocation();
  } finally {
    resumeBusy = false;
  }
}

/**
 * Re-apply the current GPS profile (expedition / nav / normal) after a preference change.
 */
export async function restartActiveLocation(): Promise<void> {
  await resumeLocationTracking();
}
