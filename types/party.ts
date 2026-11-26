/**
 * Shapes mirror supabase/schema.sql. When the Supabase client lands these become
 * the row types it returns, so the screens don't change.
 */

export type AltitudeSource = 'barometer' | 'gps';

export type MarkerType =
  | 'hazard'
  | 'water'
  | 'camp'
  | 'viewpoint'
  | 'meet_here'
  | 'cars'
  | 'summit'
  | 'bail_out';

/** Quick status shown on the map / buddy list. */
export type MemberStatus = 'resting' | 'at_camp' | 'going_ahead' | 'turning_back';

export type MessageType = 'free_text' | 'preset' | 'system';

export type SosType = 'manual' | 'no_movement' | 'off_grid_relay';

export type Party = {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number | null;
  /** Shared trip notes (party-visible). */
  briefNotes: string | null;
  /** Planned meet / start time. */
  meetAt: number | null;
  /** Expected return time. */
  returnBy: number | null;
  /** Party-visible contact — app never auto-dials. */
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
};

export type Membership = {
  partyId: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  isSharing: boolean;
  /** Optional quick status shared with the party. */
  status: MemberStatus | null;
  /** Public profile avatar URL when set. */
  avatarUrl: string | null;
  joinedAt: number;
  leftAt: number | null;
};

/** App-wide community pin (not limited to one trip). */
export type CommunityMarker = {
  id: string;
  userId: string;
  type: MarkerType;
  note: string | null;
  imageUrl: string | null;
  imagePath: string | null;
  lat: number;
  lng: number;
  createdAt: number;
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
  /**
   * Local only — never comes from the server. 'pending': raised on this phone
   * and not yet confirmed by the server, so the party has NOT been alerted.
   * 'failed': the server refused it. Absent once delivered.
   */
  delivery?: 'pending' | 'failed';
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
  /** How the message arrived — BLE nearby vs network. */
  via?: 'ble' | 'net';
};

/** One member has seen one chat message (shown as a coloured read dot). */
export type MessageRead = {
  messageId: string;
  userId: string;
  partyId: string;
  readAt: number;
};

export type PartyInviteStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'expired';

/** Directed invite to a known Trailmates user — surfaces in-app for Accept/Decline. */
export type PartyInvite = {
  id: string;
  partyId: string;
  partyName: string;
  inviterId: string;
  inviterName: string;
  inviteeId: string;
  status: PartyInviteStatus;
  createdAt: number;
  expiresAt: number;
};

export type MapMarker = {
  id: string;
  partyId: string;
  userId: string | null;
  type: MarkerType;
  /** Party-visible note; null when hidden from others (author may still see it). */
  note: string | null;
  /** When true, other members do not see the note. */
  noteHidden: boolean;
  /** Public Storage URL when a photo was attached; otherwise use category icon. */
  imageUrl: string | null;
  /** Storage object path (for delete). */
  imagePath: string | null;
  lat: number;
  lng: number;
  createdAt: number;
  /** When set on meet_here, this is an active rally target. */
  rallyAt: number | null;
};

/** One crumb on a member's path — demo stand-in for location_pings. */
export type TrailPoint = {
  lat: number;
  lng: number;
  /** Metres above ellipsoid / MSL depending on source — null when unknown. */
  altitude: number | null;
  recordedAt: number;
  accuracy?: number | null;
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
