/**
 * Fixture data for the offline demo.
 *
 * Everything the app shows comes from here until Supabase is wired up. The
 * shapes are the ones in types/party.ts, which mirror supabase/schema.sql, so
 * swapping the store's source is the only change the screens should ever see.
 *
 * The route is the Brown Tongue ascent of Scafell Pike from Wasdale Head. Real
 * coordinates and real altitudes, because plausible distances and altitude
 * differences are the whole point of the demo.
 */

import type { MapMarker, Membership, Message, Party } from '@/types/party';

export const PARTY: Party = {
  id: 'party-scafell',
  name: 'Scafell Pike — Saturday',
  inviteCode: 'K7QP2M4X',
  createdBy: 'user-sam',
  createdAt: Date.now() - 2 * 60 * 60 * 1000,
  expiresAt: Date.now() + 46 * 60 * 60 * 1000,
};

export const SELF_ID = 'user-sam';

export type MockMember = {
  membership: Membership;
  /** Where along the route they start, 0 at the car park, 1 at the summit. */
  progress: number;
  /** Route fraction per simulated second. Roughly 1.1–1.4 m/s on the ground. */
  pace: number;
  /**
   * Android handset with no usable barometer. Forces the GPS fallback path so
   * the lower-confidence rendering is visible in the demo rather than theoretical.
   */
  hasBarometer: boolean;
  batteryLevel: number;
  /**
   * Seconds since this member's last fix at start-up. Priya is deliberately
   * stale so the fade and the age badge have something to show.
   */
  staleForSec: number;
  /** Stale members stop advancing — that is what makes them stale. */
  frozen: boolean;
};

const member = (
  userId: string,
  displayName: string,
  role: 'owner' | 'member',
  extra: Partial<MockMember> & Pick<MockMember, 'progress' | 'pace'>
): MockMember => ({
  membership: {
    partyId: PARTY.id,
    userId,
    displayName,
    role,
    isSharing: true,
    joinedAt: PARTY.createdAt,
    leftAt: null,
  },
  hasBarometer: true,
  batteryLevel: 0.8,
  staleForSec: 0,
  frozen: false,
  ...extra,
});

export const MEMBERS: MockMember[] = [
  member(SELF_ID, 'Sam Ellery', 'owner', { progress: 0.62, pace: 0.00042, batteryLevel: 0.74 }),
  member('user-nadia', 'Nadia Costa', 'member', {
    progress: 0.93,
    pace: 0.00048,
    batteryLevel: 0.61,
  }),
  member('user-jamie', 'Jamie Okafor', 'member', {
    progress: 0.78,
    pace: 0.00045,
    batteryLevel: 0.88,
  }),
  member('user-tom', 'Tom Brennan', 'member', {
    progress: 0.55,
    pace: 0.0004,
    batteryLevel: 0.42,
    hasBarometer: false,
  }),
  member('user-priya', 'Priya Raman', 'member', {
    progress: 0.34,
    pace: 0.00038,
    batteryLevel: 0.23,
    staleForSec: 7 * 60,
    frozen: true,
  }),
];

export const MEMBERSHIPS: Membership[] = MEMBERS.map((m) => m.membership);

export function memberName(userId: string | null): string {
  if (!userId) return 'Someone';
  return MEMBERS.find((m) => m.membership.userId === userId)?.membership.displayName ?? 'Someone';
}

/** Stable colour index per member, so a pin keeps its identity across screens. */
export function memberIndex(userId: string): number {
  const i = MEMBERS.findIndex((m) => m.membership.userId === userId);
  return i < 0 ? 0 : i;
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

type Waypoint = { lat: number; lng: number; altitude: number };

/** Wasdale Head car park to the summit of Scafell Pike, via Brown Tongue. */
export const ROUTE: Waypoint[] = [
  { lat: 54.4676, lng: -3.274, altitude: 60 },
  { lat: 54.4655, lng: -3.264, altitude: 140 },
  { lat: 54.463, lng: -3.252, altitude: 260 },
  { lat: 54.4612, lng: -3.24, altitude: 400 },
  { lat: 54.46, lng: -3.23, altitude: 540 },
  { lat: 54.4585, lng: -3.223, altitude: 680 },
  { lat: 54.456, lng: -3.217, altitude: 830 },
  { lat: 54.4542, lng: -3.2119, altitude: 978 },
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Position along the route at `progress` (0–1), plus the heading of travel.
 * Interpolates linearly between waypoints — the route is dense enough that the
 * difference from following the real path is well inside GPS noise.
 */
export function pointOnRoute(progress: number): Waypoint & { heading: number } {
  const clamped = Math.min(1, Math.max(0, progress));
  const scaled = clamped * (ROUTE.length - 1);
  const i = Math.min(ROUTE.length - 2, Math.floor(scaled));
  const t = scaled - i;
  const a = ROUTE[i];
  const b = ROUTE[i + 1];

  // Heading of the leg being walked, in degrees clockwise from north.
  const dLat = b.lat - a.lat;
  const dLng = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  const heading = (((Math.atan2(dLng, dLat) * 180) / Math.PI) + 360) % 360;

  return {
    lat: lerp(a.lat, b.lat, t),
    lng: lerp(a.lng, b.lng, t),
    altitude: lerp(a.altitude, b.altitude, t),
    heading,
  };
}

/**
 * Pressure at a given altitude, as a barometer would read it.
 *
 * Deliberately the exact inverse of the METRES_PER_HPA relation in
 * lib/altitude.ts, so the demo's pressure differentials resolve back to the true
 * altitude differences. Fixture data that quietly disagreed with the physics
 * would make the altitude readouts look broken when they are not.
 */
export function pressureAtAltitude(altitudeM: number): number {
  const SEA_LEVEL_HPA = 1013.25;
  const METRES_PER_HPA = 8.3;
  return SEA_LEVEL_HPA - altitudeM / METRES_PER_HPA;
}

// ---------------------------------------------------------------------------
// Party content
// ---------------------------------------------------------------------------

export const INITIAL_MARKERS: MapMarker[] = [
  {
    id: 'marker-1',
    partyId: PARTY.id,
    userId: 'user-nadia',
    type: 'hazard',
    note: 'Loose scree, take the left line',
    lat: 54.4576,
    lng: -3.2202,
    createdAt: Date.now() - 22 * 60 * 1000,
  },
  {
    id: 'marker-2',
    partyId: PARTY.id,
    userId: 'user-jamie',
    type: 'water',
    note: 'Beck crossing — last fill before the top',
    lat: 54.4604,
    lng: -3.2318,
    createdAt: Date.now() - 48 * 60 * 1000,
  },
  {
    id: 'marker-3',
    partyId: PARTY.id,
    userId: SELF_ID,
    type: 'viewpoint',
    note: 'Wastwater looking back',
    lat: 54.4631,
    lng: -3.2524,
    createdAt: Date.now() - 65 * 60 * 1000,
  },
  {
    id: 'marker-4',
    partyId: PARTY.id,
    userId: 'user-tom',
    type: 'camp',
    note: 'Bothy — bail-out if weather turns',
    lat: 54.4662,
    lng: -3.2688,
    createdAt: Date.now() - 88 * 60 * 1000,
  },
];

export const INITIAL_MESSAGES: Message[] = [
  {
    id: 'msg-1',
    partyId: PARTY.id,
    userId: 'user-jamie',
    text: 'Cloud coming in above the col, visibility dropping',
    type: 'free_text',
    createdAt: Date.now() - 14 * 60 * 1000,
  },
  {
    id: 'msg-2',
    partyId: PARTY.id,
    userId: 'user-tom',
    text: 'Taking a break',
    type: 'preset',
    createdAt: Date.now() - 9 * 60 * 1000,
  },
  {
    id: 'msg-3',
    partyId: PARTY.id,
    userId: 'user-nadia',
    text: 'At the top. Wind is savage, not hanging about',
    type: 'free_text',
    createdAt: Date.now() - 4 * 60 * 1000,
  },
];

export const PRESET_MESSAGES = [
  'On my way',
  'Taking a break',
  'Wait for me',
  'Going ahead',
  'All good',
  'Turning back',
] as const;
