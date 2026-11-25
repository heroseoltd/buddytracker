/**
 * Profile name + avatar (Supabase profiles + avatars bucket).
 */

import { errorMessage } from '@/lib/format';
import { readLocalImage } from '@/lib/imageUpload';
import { getSupabase, hasSupabaseConfig } from '@/lib/supabase';

export const AVATARS_BUCKET = 'avatars';

export type UserProfile = {
  userId: string;
  displayName: string;
  avatarPath: string | null;
  avatarUrl: string | null;
};

export function publicAvatarUrl(
  path: string | null | undefined,
  cacheKey?: string | number | null
): string | null {
  if (!path || !hasSupabaseConfig()) return null;
  const { data } = getSupabase().storage.from(AVATARS_BUCKET).getPublicUrl(path);
  const url = data.publicUrl || null;
  if (!url) return null;
  if (cacheKey == null || cacheKey === '') return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(String(cacheKey))}`;
}

export async function fetchProfiles(userIds: string[]): Promise<UserProfile[]> {
  if (!hasSupabaseConfig() || userIds.length === 0) return [];
  const { data, error } = await getSupabase()
    .from('profiles')
    .select('user_id, display_name, avatar_path, updated_at')
    .in('user_id', userIds);
  if (error) throw new Error(errorMessage(error, 'Could not load profiles'));
  return (data ?? []).map((row) => {
    const avatarPath = (row.avatar_path as string | null) ?? null;
    const updatedAt = row.updated_at ? new Date(String(row.updated_at)).getTime() : Date.now();
    return {
      userId: String(row.user_id),
      displayName: String(row.display_name),
      avatarPath,
      avatarUrl: publicAvatarUrl(avatarPath, updatedAt),
    };
  });
}

export async function upsertMyProfile(opts: {
  userId: string;
  displayName: string;
  avatarPath?: string | null;
}): Promise<UserProfile> {
  const name = opts.displayName.trim().slice(0, 40);
  if (!name) throw new Error('Name required');
  const supabase = getSupabase();
  const payload: Record<string, unknown> = {
    user_id: opts.userId,
    display_name: name,
    updated_at: new Date().toISOString(),
  };
  if (opts.avatarPath !== undefined) payload.avatar_path = opts.avatarPath;

  const { data, error } = await supabase
    .from('profiles')
    .upsert(payload, { onConflict: 'user_id' })
    .select('user_id, display_name, avatar_path, updated_at')
    .maybeSingle();

  if (error) throw new Error(errorMessage(error, 'Profile save failed'));

  // Upsert can succeed while RETURNING is empty under some RLS edge cases —
  // still treat the write as success.
  if (!data) {
    const stamp = Date.now();
    return {
      userId: opts.userId,
      displayName: name,
      avatarPath: opts.avatarPath ?? null,
      avatarUrl: publicAvatarUrl(opts.avatarPath ?? null, stamp),
    };
  }

  const avatarPath = (data.avatar_path as string | null) ?? null;
  const updatedAt = data.updated_at ? new Date(String(data.updated_at)).getTime() : Date.now();
  return {
    userId: String(data.user_id),
    displayName: String(data.display_name),
    avatarPath,
    avatarUrl: publicAvatarUrl(avatarPath, updatedAt),
  };
}

export async function uploadAvatar(opts: {
  userId: string;
  uri: string;
  mimeType?: string | null;
}): Promise<string> {
  try {
    const supabase = getSupabase();
    const { body, contentType, ext } = await readLocalImage({
      uri: opts.uri,
      mimeType: opts.mimeType,
    });
    if (!body || (body as ArrayBuffer).byteLength < 32) {
      throw new Error('Photo file was empty — try another image');
    }
    // Stable path so upserts replace; cache-bust via publicAvatarUrl(?v=).
    const path = `${opts.userId}/avatar.${ext}`;
    const { error } = await supabase.storage.from(AVATARS_BUCKET).upload(path, body, {
      contentType,
      upsert: true,
      cacheControl: '60',
    });
    if (error) throw new Error(errorMessage(error, 'Avatar upload failed'));
    return path;
  } catch (e) {
    throw new Error(errorMessage(e, 'Avatar upload failed'));
  }
}
