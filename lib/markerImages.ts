/**
 * Marker photo upload helpers (Supabase Storage bucket marker-images).
 */

import { readLocalImage } from '@/lib/imageUpload';
import { getSupabase, hasSupabaseConfig } from '@/lib/supabase';

export const MARKER_IMAGES_BUCKET = 'marker-images';

export function publicMarkerImageUrl(path: string | null | undefined): string | null {
  if (!path || !hasSupabaseConfig()) return null;
  const { data } = getSupabase().storage.from(MARKER_IMAGES_BUCKET).getPublicUrl(path);
  return data.publicUrl || null;
}

/** Upload a local/picked image; returns the storage path. */
export async function uploadMarkerImage(opts: {
  partyId: string;
  markerId: string;
  uri: string;
  mimeType?: string | null;
}): Promise<string> {
  const supabase = getSupabase();
  const { body, contentType, ext } = await readLocalImage({
    uri: opts.uri,
    mimeType: opts.mimeType,
  });
  const path = `${opts.partyId}/${opts.markerId}.${ext}`;

  const { error } = await supabase.storage.from(MARKER_IMAGES_BUCKET).upload(path, body, {
    contentType,
    upsert: true,
  });
  if (error) throw error;
  return path;
}

export async function deleteMarkerImage(path: string | null | undefined): Promise<void> {
  if (!path || !hasSupabaseConfig()) return;
  try {
    await getSupabase().storage.from(MARKER_IMAGES_BUCKET).remove([path]);
  } catch {
    /* ignore */
  }
}
