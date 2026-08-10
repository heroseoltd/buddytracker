import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Battery from 'expo-battery';
import { AppState, Platform } from 'react-native';

import { LOCATION_TASK, TRACKING_CONFIG } from './config';
import { insertFixes, logEvent, SESSION_ID } from './db';

/**
 * IMPORTANT: this module is imported from index.ts before the root component is
 * registered, so defineTask runs in the global scope of the bundle.
 *
 * When the OS revives a killed app to deliver a location, it starts the JS
 * runtime and fires the task without ever mounting React. If this registration
 * lived inside a component it would not exist at that moment, the delivery would
 * be dropped, and the spike would report a tracking failure that was really a
 * wiring bug. Do not move it.
 */

type LocationTaskData = { locations: Location.LocationObject[] };

TaskManager.defineTask<LocationTaskData>(LOCATION_TASK, async ({ data, error, executionInfo }) => {
  const receivedAt = Date.now();

  if (error) {
    await logEvent('task_error', error.message ?? String(error));
    return;
  }

  const locations = data?.locations ?? [];
  if (locations.length === 0) {
    await logEvent('task_empty', 'task fired with no locations');
    return;
  }

  let battery: number | null = null;
  let lowPower: boolean | null = null;
  try {
    battery = await Battery.getBatteryLevelAsync();
    lowPower = await Battery.isLowPowerModeEnabledAsync();
  } catch {
    // Battery readings are supplementary; never let them cost us a fix.
  }

  // executionInfo.appState is iOS-only. AppState.currentState is the fallback,
  // and in a headless background relaunch it reads 'background' or 'unknown' —
  // which is itself the signal that the app was not running.
  const appState =
    (executionInfo as { appState?: string } | undefined)?.appState ??
    AppState.currentState ??
    'unknown';

  try {
    await insertFixes(locations, receivedAt, appState, battery, lowPower);
  } catch (err) {
    await logEvent('db_error', err instanceof Error ? err.message : String(err));
  }
});

export type StartResult = { ok: true } | { ok: false; reason: string };

export async function startTracking(): Promise<StartResult> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  await logEvent('permission', `foreground=${foreground.status}`);
  if (foreground.status !== 'granted') {
    return { ok: false, reason: 'Foreground location permission denied.' };
  }

  const background = await Location.requestBackgroundPermissionsAsync();
  await logEvent('permission', `background=${background.status}`);
  if (background.status !== 'granted') {
    return {
      ok: false,
      reason:
        Platform.OS === 'ios'
          ? 'Background permission denied. Needs "Always" in Settings — iOS often grants "While Using" first and only offers Always later.'
          : 'Background permission denied. Needs "Allow all the time" in app settings.',
    };
  }

  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await logEvent('tracking_already_running');
    return { ok: true };
  }

  await Location.startLocationUpdatesAsync(LOCATION_TASK, TRACKING_CONFIG);
  await logEvent('tracking_start', JSON.stringify(TRACKING_CONFIG));
  return { ok: true };
}

export async function stopTracking(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await logEvent('tracking_stop');
}

export async function isTracking(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}

/** Android-only. Battery optimisation being on is the usual cause of OEM kills. */
export async function getBatteryOptimizationEnabled(): Promise<boolean | null> {
  if (Platform.OS !== 'android') return null;
  try {
    return await Battery.isBatteryOptimizationEnabledAsync();
  } catch {
    return null;
  }
}

export async function logRuntimeStart(): Promise<void> {
  await logEvent('runtime_start', `session=${SESSION_ID} platform=${Platform.OS}`);
}
