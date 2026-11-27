/**
 * Background location via expo-task-manager + expo-location.
 *
 * Must define the task at module load (imported from app/_layout early).
 * Adaptive interval is applied when (re)starting updates; OS may still batch.
 */

import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { adaptiveInterval } from '@/lib/adaptiveInterval';
import {
  getLatestPressureHpa,
  startBarometer,
  stopBarometer,
} from '@/lib/barometer';
import { distanceM } from '@/lib/bearing';
import { getExpeditionMode } from '@/lib/preferences';
import { getState, ingestSelfFix, isLiveParty, restoreLiveParty, setDeviceGpsActive } from '@/lib/store';

export const BACKGROUND_LOCATION_TASK = 'buddytracker-background-location';

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.warn('background location task error', error.message);
    return;
  }
  const locations = (data as { locations?: Location.LocationObject[] } | undefined)
    ?.locations;
  if (!locations?.length) return;

  try {
    if (!isLiveParty()) await restoreLiveParty();
  } catch (e) {
    console.warn(
      'background location restore failed',
      e instanceof Error ? e.message : e
    );
  }

  const loc = locations[locations.length - 1];
  const pressureHpa = getLatestPressureHpa();
  let batteryLevel: number | null = null;
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (level >= 0 && Number.isFinite(level)) batteryLevel = level;
  } catch {
    /* ignore */
  }

  await ingestSelfFix({
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    altitude: loc.coords.altitude,
    altitudeSource: pressureHpa != null ? 'barometer' : 'gps',
    pressureHpa,
    accuracy: loc.coords.accuracy,
    heading:
      loc.coords.heading != null && loc.coords.heading >= 0 ? loc.coords.heading : null,
    speed: loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null,
    batteryLevel,
    recordedAt: loc.timestamp,
  });
});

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

async function readBattery(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (level < 0 || !Number.isFinite(level)) return null;
    return level;
  } catch {
    return null;
  }
}

export type BackgroundStartResult =
  | { ok: true }
  | { ok: false; reason: 'web' | 'foreground_denied' | 'background_denied' | 'unavailable' };

export async function startBackgroundLocation(): Promise<BackgroundStartResult> {
  if (Platform.OS === 'web') return { ok: false, reason: 'web' };

  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return { ok: false, reason: 'foreground_denied' };

    // Android answers this request by opening a system Settings page. Asking
    // on every resume threw the user out of the app each time they came back
    // to it, so: check quietly, and ask at most once per run, after saying why.
    const have = await Location.getBackgroundPermissionsAsync();
    if (have.status !== 'granted') {
      if (!askedForBackgroundThisRun) {
        askedForBackgroundThisRun = true;
        // Ask on the side. Waiting here would hold up the caller, which starts
        // the on-screen GPS watch next: nobody's pin should freeze because a
        // question is still on screen.
        void (async () => {
          try {
            if (!(await explainBackgroundLocation())) return;
            // Throws on Android if ACCESS_BACKGROUND_LOCATION is missing from the manifest.
            const bg = await Location.requestBackgroundPermissionsAsync();
            if (bg.status !== 'granted') return;
            const { resumeLocationTracking } = await import('@/lib/location');
            await resumeLocationTracking();
          } catch (e) {
            console.warn('background location request failed', e);
          }
        })();
      }
      return { ok: false, reason: 'background_denied' };
    }

    await startBarometer();

    const self = getState().positions[getState().selfId];
    const batteryLevel = await readBattery();
    const expedition = getExpeditionMode();
    let nav = false;
    try {
      const { isNavigationGpsMode } = await import('@/lib/location');
      nav = isNavigationGpsMode();
    } catch {
      /* ignore */
    }
    const adaptive = adaptiveInterval({
      speedMps: self?.speed ?? null,
      nearestBuddyM: nearestBuddyMetres(),
      batteryLevel,
      expeditionMode: expedition,
    });
    // Screen-off walking needs tighter caps than the clustered/stationary profile.
    const timeIntervalMs = nav ? 2_000 : expedition ? adaptive.timeIntervalMs : Math.min(adaptive.timeIntervalMs, 15_000);
    const distanceIntervalM = nav ? 3 : expedition ? adaptive.distanceIntervalM : Math.min(adaptive.distanceIntervalM, 15);

    const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (started) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }

    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: nav
        ? Location.Accuracy.High
        : expedition
          ? Location.Accuracy.Low
          : Location.Accuracy.Balanced,
      timeInterval: timeIntervalMs,
      distanceInterval: distanceIntervalM,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'Trailmates',
        notificationBody: expedition
          ? 'Expedition mode — sharing less often to save battery.'
          : isLiveParty()
            ? 'Sharing your position with your party.'
            : 'Recording your location.',
        notificationColor: '#0B0F14',
        killServiceOnDestroy: false,
      },
    });

    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: expedition ? Location.Accuracy.Low : Location.Accuracy.Balanced,
      });
      const pressureHpa = getLatestPressureHpa();
      const battery = await readBattery();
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
      console.warn('initial background GPS fix failed', e instanceof Error ? e.message : e);
    }

    setDeviceGpsActive(true);
    return { ok: true };
  } catch (e) {
    console.warn(
      'background location unavailable; falling back to foreground',
      e instanceof Error ? e.message : e
    );
    return { ok: false, reason: 'unavailable' };
  }
}

export async function stopBackgroundLocationUpdates(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (started) await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  } catch {
    /* ignore */
  }
}

export async function stopBackgroundLocation(): Promise<void> {
  await stopBackgroundLocationUpdates();
  await stopBarometer();
  setDeviceGpsActive(false);
}

let askedForBackgroundThisRun = false;

/** Say why before Android opens its Settings page. Resolves false on "Not now". */
function explainBackgroundLocation(): Promise<boolean> {
  return new Promise((resolve) => {
    void import('@/lib/dialog').then(({ showDialog }) => {
      showDialog(
        'Keep sharing with the screen off?',
        Platform.OS === 'android'
          ? 'So your group can still see you when the phone is in your pocket, Android needs location set to "Allow all the time". The next screen is the Android settings page: choose that option, then come back.'
          : 'So your group can still see you when the phone is in your pocket, allow location "Always" on the next prompt.',
        [
          { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Continue', onPress: () => resolve(true) },
        ],
        { onDismiss: () => resolve(false) }
      );
    });
  });
}

export async function getBackgroundPermissionStatus(): Promise<Location.PermissionStatus | 'web'> {
  if (Platform.OS === 'web') return 'web';
  const { status } = await Location.getBackgroundPermissionsAsync();
  return status;
}
