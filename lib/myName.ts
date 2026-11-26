/**
 * The name other people see for you. Asked for once, when you first join or
 * start a trip, and remembered — so nobody shows up on the map as "Buddy".
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'bt.myName';

let cached: string | null = null;
let loaded = false;

export async function loadMyName(): Promise<string | null> {
  if (loaded) return cached;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    cached = raw && raw.trim() ? raw.trim().slice(0, 40) : null;
  } catch {
    cached = null;
  }
  loaded = true;
  return cached;
}

/** Null until loadMyName has run, or when no name has been given. */
export function getMyNameSync(): string | null {
  return cached;
}

export async function setMyName(name: string): Promise<void> {
  const clean = name.trim().slice(0, 40);
  cached = clean || null;
  loaded = true;
  try {
    if (clean) await AsyncStorage.setItem(KEY, clean);
    else await AsyncStorage.removeItem(KEY);
  } catch (e) {
    console.warn('name save failed', e);
  }
}
