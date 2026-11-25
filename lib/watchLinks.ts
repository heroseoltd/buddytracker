/**
 * Owner-side watch link helpers (friends & family read-only share).
 */

import { getSupabase, hasSupabaseConfig } from '@/lib/supabase';

export type WatchLink = {
  id: string;
  code: string;
  notifyOnSos: boolean;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
};

function generateWatchCode(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function watchViewerUrl(code: string): string {
  const base =
    process.env.EXPO_PUBLIC_WATCH_BASE_URL ||
    // Local Vite default while developing web-watch/
    'http://localhost:5173';
  return `${base.replace(/\/$/, '')}/?c=${encodeURIComponent(code)}`;
}

export async function listActiveWatchLinks(partyId: string): Promise<WatchLink[]> {
  if (!hasSupabaseConfig()) return [];
  const { data, error } = await getSupabase()
    .from('watch_links')
    .select('id, code, notify_on_sos, created_at, expires_at, revoked_at')
    .eq('party_id', partyId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id as string,
    code: row.code as string,
    notifyOnSos: row.notify_on_sos as boolean,
    createdAt: new Date(row.created_at as string).getTime(),
    expiresAt: row.expires_at ? new Date(row.expires_at as string).getTime() : null,
    revokedAt: row.revoked_at ? new Date(row.revoked_at as string).getTime() : null,
  }));
}

export async function createWatchLink(partyId: string): Promise<WatchLink> {
  if (!hasSupabaseConfig()) {
    throw new Error('Supabase is not configured');
  }
  const code = generateWatchCode();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await getSupabase()
    .from('watch_links')
    .insert({
      party_id: partyId,
      code,
      notify_on_sos: false,
      expires_at: expiresAt,
    })
    .select('id, code, notify_on_sos, created_at, expires_at, revoked_at')
    .single();
  if (error || !data) throw error ?? new Error('create watch link failed');
  return {
    id: data.id as string,
    code: data.code as string,
    notifyOnSos: data.notify_on_sos as boolean,
    createdAt: new Date(data.created_at as string).getTime(),
    expiresAt: data.expires_at ? new Date(data.expires_at as string).getTime() : null,
    revokedAt: null,
  };
}

export async function setWatchNotifyOnSos(
  linkId: string,
  notifyOnSos: boolean
): Promise<void> {
  if (!hasSupabaseConfig()) return;
  const { error } = await getSupabase()
    .from('watch_links')
    .update({ notify_on_sos: notifyOnSos })
    .eq('id', linkId);
  if (error) throw error;
}

export async function revokeWatchLink(linkId: string): Promise<void> {
  if (!hasSupabaseConfig()) return;
  const { error } = await getSupabase()
    .from('watch_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', linkId);
  if (error) throw error;
}
