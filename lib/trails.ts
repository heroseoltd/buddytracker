import type { TrailPoint } from '@/types/party';
import { memberIndex } from '@/lib/mockData';
import { pinColor } from '@/lib/theme';
import { filterTrailPoints, shouldConnectTrail } from '@/lib/gpsFilter';

export type TrailLine = {
  /** Unique per segment so Mapbox sources don't collide. */
  id: string;
  userId: string;
  colour: string;
  isSelf: boolean;
  /** GeoJSON order: [lng, lat] — laterally offset so overlapping routes stay distinct */
  coordinates: [number, number][];
};

const METRES_PER_DEG_LAT = 111_320;
/** Spacing between parallel trails when people share the same path. */
const TRAIL_LANE_M = 10;

function offsetLngLat(
  lng: number,
  lat: number,
  eastM: number,
  northM: number
): [number, number] {
  const dLat = northM / METRES_PER_DEG_LAT;
  const dLng = eastM / (METRES_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return [lng + dLng, lat + dLat];
}

/**
 * Nudge a line sideways so several people on the same path don't paint as one stroke.
 * Lane is centred on the true track (index 0 is left of centre for even counts).
 */
function offsetLine(
  coordinates: [number, number][],
  laneIndex: number,
  laneCount: number
): [number, number][] {
  if (coordinates.length < 2 || laneCount < 2) return coordinates;
  const lateralM = (laneIndex - (laneCount - 1) / 2) * TRAIL_LANE_M;

  return coordinates.map((coord, i) => {
    const prev = coordinates[Math.max(0, i - 1)];
    const next = coordinates[Math.min(coordinates.length - 1, i + 1)];
    const midLat = (prev[1] + next[1]) / 2;
    const east = (next[0] - prev[0]) * METRES_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
    const north = (next[1] - prev[1]) * METRES_PER_DEG_LAT;
    const len = Math.hypot(east, north) || 1;
    // Perpendicular to travel direction.
    return offsetLngLat(coord[0], coord[1], (-north / len) * lateralM, (east / len) * lateralM);
  });
}

function splitSegments(points: TrailPoint[]): TrailPoint[][] {
  const segments: TrailPoint[][] = [];
  let cur: TrailPoint[] = [];
  for (const p of points) {
    const last = cur[cur.length - 1];
    if (
      last &&
      !shouldConnectTrail(
        { lat: last.lat, lng: last.lng, recordedAt: last.recordedAt, accuracy: last.accuracy },
        { lat: p.lat, lng: p.lng, recordedAt: p.recordedAt, accuracy: p.accuracy }
      )
    ) {
      if (cur.length >= 2) segments.push(cur);
      cur = [p];
      continue;
    }
    cur.push(p);
  }
  if (cur.length >= 2) segments.push(cur);
  return segments;
}

/** Build coloured polylines for map layers from the store's crumb lists. */
export function buildTrailLines(
  trails: Record<string, TrailPoint[]>,
  userIds: string[],
  selfId?: string
): TrailLine[] {
  const people = userIds
    .map((userId) => {
      const points = trails[userId];
      if (!points || points.length < 2) return null;
      const cleaned = filterTrailPoints(points);
      if (cleaned.length < 2) return null;
      return { userId, points: cleaned };
    })
    .filter((t): t is { userId: string; points: TrailPoint[] } => t != null);

  people.sort((a, b) => memberIndex(a.userId) - memberIndex(b.userId));
  const laneCount = people.length;

  const lines: TrailLine[] = [];
  people.forEach((person, laneIndex) => {
    const segs = splitSegments(person.points);
    segs.forEach((seg, i) => {
      const raw = seg.map((p): [number, number] => [p.lng, p.lat]);
      lines.push({
        id: `${person.userId}:${i}`,
        userId: person.userId,
        colour: pinColor(memberIndex(person.userId)),
        isSelf: selfId != null && person.userId === selfId,
        coordinates: offsetLine(raw, laneIndex, laneCount),
      });
    });
  });
  return lines;
}
