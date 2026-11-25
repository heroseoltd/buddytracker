import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';

function readExtra(key: string): string {
  const fromExtra = Constants.expoConfig?.extra?.[key];
  if (typeof fromExtra === 'string' && fromExtra.length > 0) return fromExtra;
  return '';
}

export function getSupabaseUrl(): string {
  return (
    process.env.EXPO_PUBLIC_SUPABASE_URL ||
    readExtra('supabaseUrl') ||
    ''
  );
}

export function getSupabaseAnonKey(): string {
  return (
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
    readExtra('supabaseAnonKey') ||
    ''
  );
}

export function hasSupabaseConfig(): boolean {
  const url = getSupabaseUrl();
  const key = getSupabaseAnonKey();
  return url.startsWith('http') && key.length > 20;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!hasSupabaseConfig()) {
    throw new Error('Supabase is not configured. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.');
  }
  if (!client) {
    client = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

/** Anonymous sign-in so each device has a stable auth.uid() for RLS. */
export async function ensureAnonSession(): Promise<string> {
  const supabase = getSupabase();
  const { data: existing } = await supabase.auth.getSession();
  if (existing.session?.user?.id) return existing.session.user.id;

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  if (!data.user) throw new Error('Anonymous sign-in returned no user');
  return data.user.id;
}

export type CreatePartyResult = { partyId: string; inviteCode: string };

export async function createPartyRemote(
  name: string,
  displayName: string
): Promise<CreatePartyResult> {
  await ensureAnonSession();
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('create_party', {
    p_name: name,
    p_display_name: displayName,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { partyId: row.party_id as string, inviteCode: row.invite_code as string };
}

export type JoinPartyStatus =
  | 'joined'
  | 'invalid_or_expired_code'
  | 'rate_limited'
  | 'not_authenticated';

export async function joinPartyRemote(
  inviteCode: string,
  displayName: string
): Promise<{ status: JoinPartyStatus; partyId?: string }> {
  await ensureAnonSession();
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('join_party', {
    p_invite_code: inviteCode,
    p_display_name: displayName,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return {
    status: row.status as JoinPartyStatus,
    partyId: row.party_id as string | undefined,
  };
}

export async function leavePartyRemote(partyId: string): Promise<void> {
  await ensureAnonSession();
  const { error } = await getSupabase().rpc('leave_party', { p_party_id: partyId });
  if (error) throw error;
}

/** Active membership for this device, if any — used to restore a trip after process death. */
export async function fetchActiveMembership(): Promise<{
  partyId: string;
  inviteCode: string;
  partyName: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedAt: number;
} | null> {
  const userId = await ensureAnonSession();
  const supabase = getSupabase();
  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select('party_id, display_name, role, joined_at')
    .eq('user_id', userId)
    .is('left_at', null)
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (memErr) throw memErr;
  if (!mem?.party_id) return null;

  const { data: party, error: partyErr } = await supabase
    .from('parties')
    .select('id, name, invite_code')
    .eq('id', mem.party_id)
    .maybeSingle();
  if (partyErr) throw partyErr;
  if (!party?.id) return null;

  const role = mem.role === 'owner' ? 'owner' : 'member';
  const joinedAt = mem.joined_at ? new Date(String(mem.joined_at)).getTime() : Date.now();
  return {
    partyId: String(party.id),
    inviteCode: String(party.invite_code ?? ''),
    partyName: String(party.name || 'Trip'),
    userId,
    displayName: String(mem.display_name || 'Buddy'),
    role,
    joinedAt: Number.isFinite(joinedAt) ? joinedAt : Date.now(),
  };
}

export async function deleteMyDataRemote(): Promise<void> {
  await ensureAnonSession();
  const { error } = await getSupabase().rpc('delete_my_data');
  if (error) throw error;
}

export async function registerPushToken(expoPushToken: string): Promise<void> {
  if (!hasSupabaseConfig()) return;
  const userId = await ensureAnonSession();
  const supabase = getSupabase();
  const { error } = await supabase.from('push_tokens').upsert({
    user_id: userId,
    expo_push_token: expoPushToken,
  });
  if (error) throw error;
}
