import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'bt.lastKnownFix';

export type LastKnownFix = {
  lat: number;
  lng: number;
  altitude: number | null;
  accuracy: number | null;
  heading: number | null;
  recordedAt: number;
};

let memory: LastKnownFix | null = null;

export function getLastKnownFixSync(): LastKnownFix | null {
  return memory;
}

export async function loadLastKnownFix(): Promise<LastKnownFix | null> {
  if (memory) return memory;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastKnownFix;
    if (
      typeof parsed?.lat !== 'number' ||
      typeof parsed?.lng !== 'number' ||
      !Number.isFinite(parsed.lat) ||
      !Number.isFinite(parsed.lng)
    ) {
      return null;
    }
    memory = parsed;
    return memory;
  } catch {
    return null;
  }
}

export async function saveLastKnownFix(fix: LastKnownFix): Promise<void> {
  memory = fix;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(fix));
  } catch {
    // ignore
  }
}
