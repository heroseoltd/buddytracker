import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'bt.liveParty';

export type LivePartySession = {
  partyId: string;
  inviteCode: string;
  partyName: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedAt: number;
};

function parseSession(raw: string): LivePartySession | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LivePartySession>;
    if (
      !parsed ||
      typeof parsed.partyId !== 'string' ||
      typeof parsed.inviteCode !== 'string' ||
      typeof parsed.userId !== 'string'
    ) {
      return null;
    }
    if (parsed.partyId === 'party-scafell') return null;
    const role = parsed.role === 'owner' ? 'owner' : 'member';
    return {
      partyId: parsed.partyId,
      inviteCode: parsed.inviteCode,
      partyName: typeof parsed.partyName === 'string' && parsed.partyName.trim() ? parsed.partyName : 'Trip',
      userId: parsed.userId,
      displayName:
        typeof parsed.displayName === 'string' && parsed.displayName.trim()
          ? parsed.displayName
          : 'Buddy',
      role,
      joinedAt:
        typeof parsed.joinedAt === 'number' && Number.isFinite(parsed.joinedAt)
          ? parsed.joinedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export async function loadLivePartySession(): Promise<LivePartySession | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    return parseSession(raw);
  } catch {
    return null;
  }
}

export async function saveLivePartySession(session: LivePartySession): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export async function clearLivePartySession(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
