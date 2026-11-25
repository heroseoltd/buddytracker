import AsyncStorage from '@react-native-async-storage/async-storage';

const QUIET_KEY = 'bt.quietChat';
const EXPEDITION_KEY = 'bt.expeditionMode';
const SNAP_PATHS_KEY = 'bt.planSnapToPaths';

type Listener = () => void;
const listeners = new Set<Listener>();

let quietChat = false;
let expeditionMode = false;
/** Route planner: snap each tap onto nearby paths. Default on. */
let planSnapToPaths = true;
let loaded = false;

function emit() {
  for (const l of listeners) l();
}

export async function loadPreferences(): Promise<void> {
  if (loaded) return;
  try {
    const [quiet, expedition, snap] = await Promise.all([
      AsyncStorage.getItem(QUIET_KEY),
      AsyncStorage.getItem(EXPEDITION_KEY),
      AsyncStorage.getItem(SNAP_PATHS_KEY),
    ]);
    quietChat = quiet === '1';
    expeditionMode = expedition === '1';
    planSnapToPaths = snap !== '0';
  } catch {
    quietChat = false;
    expeditionMode = false;
    planSnapToPaths = true;
  }
  loaded = true;
  emit();
}

export function getQuietChat(): boolean {
  return quietChat;
}

export async function setQuietChat(value: boolean): Promise<void> {
  quietChat = value;
  emit();
  try {
    await AsyncStorage.setItem(QUIET_KEY, value ? '1' : '0');
  } catch {
    // ignore
  }
}

/** Long-day / multi-day trips: slower, lower-accuracy GPS to stretch battery. */
export function getExpeditionMode(): boolean {
  return expeditionMode;
}

export async function setExpeditionMode(value: boolean): Promise<void> {
  if (expeditionMode === value) return;
  expeditionMode = value;
  emit();
  try {
    await AsyncStorage.setItem(EXPEDITION_KEY, value ? '1' : '0');
  } catch {
    // ignore
  }
  // Apply new GPS profile immediately if location is already running.
  try {
    const { restartActiveLocation } = await import('@/lib/location');
    await restartActiveLocation();
  } catch (e) {
    console.warn('expedition mode location restart failed', e);
  }
}

/**
 * How long before a pin looks "stale". Wider in expedition mode so the UI
 * matches the slower ping schedule instead of flashing stale every cycle.
 */
export function getStaleAfterMs(): number {
  return expeditionMode ? 6 * 60 * 1000 : 2 * 60 * 1000;
}

/** Snap sketched waypoints onto nearby paths while planning a route. */
export function getPlanSnapToPaths(): boolean {
  return planSnapToPaths;
}

export async function setPlanSnapToPaths(value: boolean): Promise<void> {
  if (planSnapToPaths === value) return;
  planSnapToPaths = value;
  emit();
  try {
    await AsyncStorage.setItem(SNAP_PATHS_KEY, value ? '1' : '0');
  } catch {
    // ignore
  }
}

export function subscribePreferences(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
