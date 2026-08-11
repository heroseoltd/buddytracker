/**
 * Shapes mirror supabase/schema.sql. When the Supabase client lands these become
 * the row types it returns, so the screens don't change.
 */

export type AltitudeSource = 'barometer' | 'gps';

export type MarkerType = 'hazard' | 'water' | 'camp' | 'viewpoint';

export type MessageType = 'free_text' | 'preset' | 'system';

export type SosType = 'manual' | 'no_movement' | 'off_grid_relay';

export type Party = {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number | null;
};

export type Membership = {
  partyId: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  isSharing: boolean;
  joinedAt: number;
  leftAt: number | null;
};

export type Position = {
  partyId: string;
  userId: string;
  lat: number;
  lng: number;
  altitude: number | null;
  altitudeSource: AltitudeSource | null;
  /** Raw barometer reading. Absent when the device has no barometer. */
  pressureHpa: number | null;
  accuracy: number | null;
  /** Degrees clockwise from true north. */
  heading: number | null;
  /** Metres per second. */
  speed: number | null;
  /** 0.0–1.0 */
  batteryLevel: number | null;
  updatedAt: number;
};

export type SosEvent = {
  id: string;
  partyId: string;
  userId: string;
  type: SosType;
  lat: number | null;
  lng: number | null;
  resolvedAt: number | null;
  createdAt: number;
};

export type SosAcknowledgement = {
  sosEventId: string;
  userId: string;
  ackedAt: number;
};

export type Message = {
  id: string;
  partyId: string;
  userId: string | null;
  text: string;
  type: MessageType;
  createdAt: number;
};

export type MapMarker = {
  id: string;
  partyId: string;
  userId: string | null;
  type: MarkerType;
  note: string | null;
  lat: number;
  lng: number;
  createdAt: number;
};

/** A member joined to their latest position — what the list and map render. */
export type Buddy = {
  membership: Membership;
  position: Position | null;
  /** Metres. Null when either side has no position. */
  distanceM: number | null;
  /** Degrees clockwise from true north. */
  bearingDeg: number | null;
  /** Metres. Positive means they are above you. */
  altitudeDeltaM: number | null;
  altitudeConfidence: 'barometric' | 'gps' | 'none';
  /** Milliseconds since their last fix. */
  ageMs: number | null;
  isStale: boolean;
};
