/**
 * Community (app-wide) map pins — camps, water, etc. near the user.
 */

import { publicMarkerImageUrl, MARKER_IMAGES_BUCKET } from '@/lib/markerImages';
import { readLocalImage } from '@/lib/imageUpload';
import { getSupabase, hasSupabaseConfig } from '@/lib/supabase';
import type { CommunityMarker, MarkerType } from '@/types/party';

/** ~55 km box at mid-latitudes. */
const NEARBY_DEG = 0.5;

type CommunityRow = {
  id: string;
  user_id: string;
  type: MarkerType;
  note: string | null;
  image_path: string | null;
  lat: number;
  lng: number;
  created_at: string;
};

function mapRow(row: CommunityRow): CommunityMarker {
  const imagePath = row.image_path;
  return {
    id: String(row.id),
    userId: row.user_id,
    type: row.type,
    note: row.note,
    imagePath,
    imageUrl: publicMarkerImageUrl(imagePath),
    lat: row.lat,
    lng: row.lng,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export async function fetchNearbyCommunityMarkers(
  lat: number,
  lng: number
): Promise<CommunityMarker[]> {
  if (!hasSupabaseConfig()) return [];
  const { data, error } = await getSupabase()
    .from('community_markers')
    .select('id, user_id, type, note, image_path, lat, lng, created_at')
    .gte('lat', lat - NEARBY_DEG)
    .lte('lat', lat + NEARBY_DEG)
    .gte('lng', lng - NEARBY_DEG)
    .lte('lng', lng + NEARBY_DEG)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data as CommunityRow[] | null) ?? []).map(mapRow);
}

export async function insertCommunityMarker(opts: {
  userId: string;
  type: MarkerType;
  note: string | null;
  lat: number;
  lng: number;
  localImageUri?: string | null;
  localImageMime?: string | null;
}): Promise<CommunityMarker> {
  const supabase = getSupabase();
  const note = opts.note?.trim() || null;
  const { data, error } = await supabase
    .from('community_markers')
    .insert({
      user_id: opts.userId,
      type: opts.type,
      note,
      lat: opts.lat,
      lng: opts.lng,
    })
    .select('id, user_id, type, note, image_path, lat, lng, created_at')
    .single();
  if (error || !data) throw error ?? new Error('Community pin failed');

  let imagePath: string | null = null;
  let imageUrl: string | null = opts.localImageUri ?? null;
  const id = String(data.id);

  if (opts.localImageUri) {
    try {
      const { body, contentType, ext } = await readLocalImage({
        uri: opts.localImageUri,
        mimeType: opts.localImageMime,
      });
      const path = `community/${id}.${ext}`;
      const { error: upErr } = await supabase.storage.from(MARKER_IMAGES_BUCKET).upload(path, body, {
        contentType,
        upsert: true,
      });
      if (!upErr) {
        const { error: imgErr } = await supabase
          .from('community_markers')
          .update({ image_path: path })
          .eq('id', id);
        if (!imgErr) {
          imagePath = path;
          imageUrl = publicMarkerImageUrl(path);
        }
      }
    } catch (e) {
      console.warn('community marker image upload failed', e);
    }
  }

  return {
    id,
    userId: opts.userId,
    type: opts.type,
    note,
    imagePath,
    imageUrl,
    lat: opts.lat,
    lng: opts.lng,
    createdAt: new Date(data.created_at as string).getTime(),
  };
}

export async function deleteCommunityMarker(id: string): Promise<void> {
  const { error } = await getSupabase().from('community_markers').delete().eq('id', id);
  if (error) throw error;
}
