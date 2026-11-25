/**
 * Device barometer probe. Android support is inconsistent — always check
 * isAvailableAsync rather than assuming by platform.
 */

import { Platform } from 'react-native';
import { Barometer } from 'expo-sensors';

let latestHpa: number | null = null;
let available: boolean | null = null;
let subscription: { remove: () => void } | null = null;

export function getLatestPressureHpa(): number | null {
  return latestHpa;
}

/** null until probed; then true/false. */
export function getBarometerAvailable(): boolean | null {
  return available;
}

/** Probe availability without starting a listener (for Profile). */
export async function probeBarometer(): Promise<boolean> {
  if (available != null) return available;
  if (Platform.OS === 'web') {
    available = false;
    return false;
  }
  try {
    available = await Barometer.isAvailableAsync();
  } catch {
    available = false;
  }
  return available;
}

export async function startBarometer(): Promise<boolean> {
  const ok = await probeBarometer();
  if (!ok) return false;

  await stopBarometer();
  // ~1 Hz is enough; pressure changes slowly for walking altitude deltas.
  Barometer.setUpdateInterval(1000);
  subscription = Barometer.addListener((reading) => {
    // expo-sensors reports pressure in hPa on both platforms.
    if (typeof reading.pressure === 'number' && Number.isFinite(reading.pressure)) {
      latestHpa = reading.pressure;
    }
  });
  return true;
}

export async function stopBarometer(): Promise<void> {
  if (subscription) {
    subscription.remove();
    subscription = null;
  }
}
