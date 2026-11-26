/**
 * Export the walker's recorded trail as a shareable GPX file.
 */

import { Platform, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as IntentLauncher from 'expo-intent-launcher';

import {
  buildGpxCourseXml,
  buildGpxXml,
  coursePointsFromCoordinates,
  gpxFilename,
} from '@/lib/gpx';
import { getState, isLiveParty } from '@/lib/store';
import { hasSupabaseConfig, getSupabase } from '@/lib/supabase';
import type { TrailPoint } from '@/types/party';
import { showDialog } from '@/lib/dialog';

const EXPORT_PING_LIMIT = 5_000;
const GARMIN_CONNECT = 'com.garmin.android.apps.connectmobile';
const GARMIN_EXPLORE = 'com.garmin.android.apps.explore';
/** FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK */
const GARMIN_INTENT_FLAGS = 1 | 268435456;

async function fetchPingsForExport(): Promise<TrailPoint[] | null> {
  if (!isLiveParty() || !hasSupabaseConfig()) return null;
  const state = getState();
  try {
    const { data, error } = await getSupabase()
      .from('location_pings')
      .select('lat, lng, altitude, recorded_at')
      .eq('party_id', state.party.id)
      .eq('user_id', state.selfId)
      .order('recorded_at', { ascending: true })
      .limit(EXPORT_PING_LIMIT);
    if (error || !data?.length) return null;
    return data.map((row) => ({
      lat: row.lat as number,
      lng: row.lng as number,
      altitude: (row.altitude as number | null) ?? null,
      recordedAt: new Date(row.recorded_at as string).getTime(),
    }));
  } catch {
    return null;
  }
}

/** Prefer server pings when available; fall back to the on-device breadcrumb trail. */
export async function loadSelfTrackPoints(): Promise<TrailPoint[]> {
  const fromServer = await fetchPingsForExport();
  if (fromServer && fromServer.length >= 2) return fromServer;
  const state = getState();
  return state.trails[state.selfId] ?? [];
}

export async function exportSelfTrackGpx(opts?: {
  name?: string;
}): Promise<{ points: number; filename: string }> {
  const state = getState();
  const points = await loadSelfTrackPoints();
  if (points.length < 2) {
    throw new Error('Need at least two track points before exporting.');
  }

  const name =
    opts?.name?.trim() ||
    `${state.party.name || 'Trailmates'} — ${state.memberships.find((m) => m.userId === state.selfId)?.displayName ?? 'track'}`;

  const xml = buildGpxXml({ name, points });
  const filename = gpxFilename(name);
  await shareGpxXml({ name, xml, dialogTitle: 'Export track' });
  return { points: points.length, filename };
}

/** Share any GPX XML string via the system share sheet / download. */
export async function shareGpxXml(opts: {
  name: string;
  xml: string;
  dialogTitle?: string;
  /** Prefer Garmin Connect / Explore on Android instead of a generic chooser. */
  openGarmin?: boolean;
}): Promise<{ filename: string }> {
  const filename = gpxFilename(opts.name);

  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined') {
      const blob = new Blob([opts.xml], { type: 'application/gpx+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      return { filename };
    }
    await Share.share({ message: opts.xml, title: filename });
    return { filename };
  }

  const dir = FileSystem.cacheDirectory;
  if (!dir) throw new Error('No cache directory available');
  const uri = `${dir}${filename}`;
  await FileSystem.writeAsStringAsync(uri, opts.xml, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  if (opts.openGarmin && Platform.OS === 'android') {
    const opened = await openGpxInGarminAndroid(uri);
    if (opened) return { filename };
  }

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, {
      // Garmin Connect does not register for application/gpx+xml on Android.
      mimeType: Platform.OS === 'android' ? 'application/octet-stream' : 'application/gpx+xml',
      dialogTitle: opts.dialogTitle ?? 'Export GPX',
      UTI: 'com.topografix.gpx',
    });
  } else {
    await Share.share({ url: uri, title: filename, message: filename });
  }

  return { filename };
}

async function openGpxInGarminAndroid(fileUri: string): Promise<boolean> {
  let contentUri: string;
  try {
    contentUri = await FileSystem.getContentUriAsync(fileUri);
  } catch {
    return false;
  }

  for (const pkg of [GARMIN_CONNECT, GARMIN_EXPLORE]) {
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        type: 'application/octet-stream',
        flags: GARMIN_INTENT_FLAGS,
        packageName: pkg,
      });
      return true;
    } catch {
      try {
        await IntentLauncher.startActivityAsync('android.intent.action.SEND', {
          type: 'application/octet-stream',
          extra: {
            'android.intent.extra.STREAM': contentUri,
            'android.intent.extra.SUBJECT': gpxFilename('route'),
          },
          flags: GARMIN_INTENT_FLAGS,
          packageName: pkg,
        });
        return true;
      } catch {
        // try the next Garmin app
      }
    }
  }
  return false;
}

export const GARMIN_COURSE_HINT =
  'Opens Garmin Connect if it is installed. Save as a course, then sync the watch — it will not appear live on the hill.';

/** Planned route as a GPX course (route + track, no activity timestamps). */
export async function shareRouteAsGpxCourse(opts: {
  name: string;
  coordinates: [number, number][];
  elevations?: (number | null)[];
}): Promise<{ points: number; filename: string }> {
  const points = coursePointsFromCoordinates(opts.coordinates, opts.elevations);
  if (points.length < 2) {
    throw new Error('Need at least two points to send.');
  }
  const xml = buildGpxCourseXml({ name: opts.name, points });
  const { filename } = await shareGpxXml({
    name: opts.name,
    xml,
    dialogTitle: 'Send to Garmin',
    openGarmin: true,
  });
  return { points: points.length, filename };
}

export function promptSendRouteToGarmin(route: {
  name: string;
  coordinates: [number, number][];
  elevations?: (number | null)[];
}): void {
  void shareRouteAsGpxCourse(route).catch((e) =>
    showDialog(
      'Garmin',
      e instanceof Error
        ? e.message
        : 'Could not open Garmin Connect. Install it, or share the GPX to another app.'
    )
  );
}

/** Export a My trips entry as GPX. Planned routes go out as a Garmin-friendly course. */
export async function exportSavedTripGpx(trip: {
  name: string;
  coordinates: [number, number][];
  elevations?: (number | null)[];
  kind?: 'planned' | 'completed';
}): Promise<{ points: number; filename: string }> {
  if (trip.coordinates.length < 2) {
    throw new Error('Need at least two points to export.');
  }
  if (trip.kind !== 'completed') {
    return shareRouteAsGpxCourse(trip);
  }
  const points = trip.coordinates.map(([lng, lat], i) => ({
    lat,
    lng,
    altitude:
      trip.elevations?.[i] != null && Number.isFinite(trip.elevations[i]!)
        ? trip.elevations[i]!
        : null,
    recordedAt: 0,
  }));
  const xml = buildGpxXml({ name: trip.name, points });
  const { filename } = await shareGpxXml({
    name: trip.name,
    xml,
    dialogTitle: 'Export route',
  });
  return { points: points.length, filename };
}
