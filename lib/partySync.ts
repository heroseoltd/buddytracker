/**
 * Live party sync: memberships, positions, SOS, messages, map markers,
 * route overlays — initial fetch + Realtime.
 */

import type { RealtimeChannel } from '@supabase/supabase-js';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { ensureAnonSession, getSupabase, hasSupabaseConfig } from '@/lib/supabase';
import {
  applyRemoteAcknowledgement,
  applyRemoteAcknowledgements,
  applyRemoteGpxTrack,
  applyRemoteGpxTracks,
  applyRemoteMarker,
  applyRemoteMarkers,
  applyRemoteMemberships,
  applyRemoteMessage,
  applyRemoteMessageRead,
  applyRemoteMessageReads,
  applyRemoteMessages,
  applyRemoteParty,
  applyRemotePosition,
  applyRemoteSosEvent,
  applyRemoteSosEvents,
  getState,
  mergePrivateMarkerNotes,
  removeRemoteGpxTrack,
  removeRemoteMarker,
  removeRemotePosition,
  upsertRemoteMembership,
} from '@/lib/store';
import { publicMarkerImageUrl } from '@/lib/markerImages';
import { unpackTrackCoordinates, type GpxTrack } from '@/lib/gpx';
import type {
  AltitudeSource,
  MapMarker,
  MarkerType,
  Membership,
  Message,
  MessageRead,
  MessageType,
  Party,
  Position,
  SosAcknowledgement,
  SosEvent,
  SosType,
} from '@/types/party';

/** Map pins: poll roster often. Chat/markers can lag. */
const ROSTER_POLL_MS = 8_000;
/** Safety-net refetch for chat, SOS, overlays. */
const SNAPSHOT_POLL_MS = 45_000;

type MembershipRow = {
  party_id: string;
  user_id: string;
  display_name: string;
  role: 'owner' | 'member';
  is_sharing: boolean;
  status: 'resting' | 'at_camp' | 'going_ahead' | 'turning_back' | null;
  joined_at: string;
  left_at: string | null;
};

type PositionRow = {
  party_id: string;
  user_id: string;
  lat: number;
  lng: number;
  altitude: number | null;
  altitude_source: AltitudeSource | null;
  pressure_hpa: number | null;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  battery_level: number | null;
  updated_at: string;
};

type SosEventRow = {
  id: string;
  party_id: string;
  user_id: string;
  type: SosType;
  lat: number | null;
  lng: number | null;
  resolved_at: string | null;
  created_at: string;
};

type SosAckRow = {
  sos_event_id: string;
  user_id: string;
  acked_at: string;
};

type MessageRow = {
  id: number;
  party_id: string;
  user_id: string | null;
  text: string;
  type: MessageType;
  created_at: string;
};

type MessageReadRow = {
  message_id: number;
  user_id: string;
  party_id: string;
  read_at: string;
};

type MarkerRow = {
  id: string;
  party_id: string;
  user_id: string | null;
  type: MarkerType;
  note: string | null;
  note_hidden: boolean;
  image_path: string | null;
  lat: number;
  lng: number;
  created_at: string;
  rally_at?: string | null;
};

type PartyRow = {
  id: string;
  name: string;
  invite_code: string;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  brief_notes: string | null;
  meet_at: string | null;
  return_by: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
};

type PrivateNoteRow = {
  marker_id: string;
  note: string;
};

type RouteOverlayRow = {
  id: string;
  party_id: string;
  user_id: string;
  name: string;
  coordinates: [number, number][] | unknown;
  created_at: string;
};

let channel: RealtimeChannel | null = null;
let activePartyId: string | null = null;
let rosterPoll: ReturnType<typeof setInterval> | null = null;
let snapshotPoll: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove: () => void } | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastStartAt = 0;

function mapMembership(row: MembershipRow, avatarUrl: string | null = null): Membership {
  return {
    partyId: row.party_id,
    userId: row.user_id,
    displayName: row.display_name,
    role: row.role,
    isSharing: row.is_sharing,
    status: row.status ?? null,
    avatarUrl,
    joinedAt: new Date(row.joined_at).getTime(),
    leftAt: row.left_at ? new Date(row.left_at).getTime() : null,
  };
}

function mapPosition(row: PositionRow): Position {
  return {
    partyId: row.party_id,
    userId: row.user_id,
    lat: row.lat,
    lng: row.lng,
    altitude: row.altitude,
    altitudeSource: row.altitude_source,
    pressureHpa: row.pressure_hpa,
    accuracy: row.accuracy,
    heading: row.heading,
    speed: row.speed,
    batteryLevel: row.battery_level,
    updatedAt: new Date(row.updated_at).getTime(),
  };
}

function mapSosEvent(row: SosEventRow): SosEvent {
  return {
    id: row.id,
    partyId: row.party_id,
    userId: row.user_id,
    type: row.type,
    lat: row.lat,
    lng: row.lng,
    resolvedAt: row.resolved_at ? new Date(row.resolved_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function mapAck(row: SosAckRow): SosAcknowledgement {
  return {
    sosEventId: row.sos_event_id,
    userId: row.user_id,
    ackedAt: new Date(row.acked_at).getTime(),
  };
}

function mapMessage(row: MessageRow): Message {
  return {
    id: String(row.id),
    partyId: row.party_id,
    userId: row.user_id,
    text: row.text,
    type: row.type,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function mapMessageRead(row: MessageReadRow): MessageRead {
  return {
    messageId: String(row.message_id),
    userId: row.user_id,
    partyId: row.party_id,
    readAt: new Date(row.read_at).getTime(),
  };
}

function mapMarker(row: MarkerRow): MapMarker {
  const imagePath = row.image_path ?? null;
  return {
    id: String(row.id),
    partyId: row.party_id,
    userId: row.user_id,
    type: row.type,
    note: row.note,
    noteHidden: Boolean(row.note_hidden),
    imagePath,
    imageUrl: publicMarkerImageUrl(imagePath),
    lat: row.lat,
    lng: row.lng,
    createdAt: new Date(row.created_at).getTime(),
    rallyAt: row.rally_at ? new Date(row.rally_at).getTime() : null,
  };
}

function mapParty(row: PartyRow): Party {
  return {
    id: String(row.id),
    name: row.name,
    inviteCode: row.invite_code,
    createdBy: row.created_by ?? '',
    createdAt: new Date(row.created_at).getTime(),
    expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null,
    briefNotes: row.brief_notes ?? null,
    meetAt: row.meet_at ? new Date(row.meet_at).getTime() : null,
    returnBy: row.return_by ? new Date(row.return_by).getTime() : null,
    emergencyContactName: row.emergency_contact_name ?? null,
    emergencyContactPhone: row.emergency_contact_phone ?? null,
  };
}

function mapRouteOverlay(row: RouteOverlayRow): GpxTrack | null {
  const unpacked = unpackTrackCoordinates(row.coordinates);
  if (!unpacked) return null;
  return {
    id: String(row.id),
    name: row.name,
    coordinates: unpacked.coordinates,
    elevations: unpacked.elevations,
    partyId: row.party_id,
    userId: row.user_id,
    createdAt: new Date(row.created_at).getTime(),
  };
}

async function refreshRealtimeAuth(): Promise<void> {
  try {
    const supabase = getSupabase();
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) await supabase.realtime.setAuth(token);
  } catch (e) {
    console.warn('realtime auth refresh failed', e);
  }
}

function applyRoster(
  partyRow: PartyRow | null,
  memberRows: MembershipRow[],
  positionRows: PositionRow[]
): void {
  if (partyRow) applyRemoteParty(mapParty(partyRow));

  if (memberRows.length === 0) {
    console.warn(
      'party snapshot returned 0 memberships; keeping previous roster (likely auth/RLS glitch)'
    );
  } else {
    applyRemoteMemberships(memberRows.map((row) => mapMembership(row)));
  }

  for (const row of positionRows) {
    applyRemotePosition(mapPosition(row));
  }
}

/** Party + members + pins only — fast enough to run every few seconds. */
export async function fetchPartyRoster(partyId: string): Promise<void> {
  if (!hasSupabaseConfig()) return;
  await ensureAnonSession();
  await refreshRealtimeAuth();
  const supabase = getSupabase();

  const [
    { data: partyRow, error: partyErr },
    { data: members, error: memErr },
    { data: positions, error: posErr },
  ] = await Promise.all([
    supabase
      .from('parties')
      .select(
        'id, name, invite_code, created_by, created_at, expires_at, brief_notes, meet_at, return_by, emergency_contact_name, emergency_contact_phone'
      )
      .eq('id', partyId)
      .maybeSingle(),
    supabase
      .from('memberships')
      .select('party_id, user_id, display_name, role, is_sharing, status, joined_at, left_at')
      .eq('party_id', partyId)
      .is('left_at', null),
    supabase
      .from('current_positions')
      .select(
        'party_id, user_id, lat, lng, altitude, altitude_source, pressure_hpa, accuracy, heading, speed, battery_level, updated_at'
      )
      .eq('party_id', partyId),
  ]);

  if (partyErr) throw partyErr;
  if (memErr) throw memErr;
  if (posErr) throw posErr;

  applyRoster(
    (partyRow as PartyRow | null) ?? null,
    (members as MembershipRow[] | null) ?? [],
    (positions as PositionRow[] | null) ?? []
  );
}

async function fetchPartyExtras(partyId: string): Promise<void> {
  if (!hasSupabaseConfig()) return;
  const supabase = getSupabase();

  const [
    { data: sosRows, error: sosErr },
    { data: messageRows, error: msgErr },
    { data: markerRows, error: markerErr },
    { data: routeRows, error: routeErr },
  ] = await Promise.all([
    supabase
      .from('sos_events')
      .select('id, party_id, user_id, type, lat, lng, resolved_at, created_at')
      .eq('party_id', partyId)
      .order('created_at', { ascending: false })
      .limit(40),
    supabase
      .from('messages')
      .select('id, party_id, user_id, text, type, created_at')
      .eq('party_id', partyId)
      .order('created_at', { ascending: true })
      .limit(200),
    supabase
      .from('map_markers')
      .select(
        'id, party_id, user_id, type, note, note_hidden, image_path, lat, lng, created_at, rally_at'
      )
      .eq('party_id', partyId)
      .order('created_at', { ascending: true }),
    supabase
      .from('route_overlays')
      .select('id, party_id, user_id, name, coordinates, created_at')
      .eq('party_id', partyId)
      .order('created_at', { ascending: true }),
  ]);

  if (sosErr) throw sosErr;
  if (msgErr) throw msgErr;
  if (markerErr) throw markerErr;
  if (routeErr) throw routeErr;

  try {
    const ids = getState().memberships.map((m) => m.userId);
    if (ids.length > 0) {
      const { fetchProfiles } = await import('@/lib/profiles');
      const profiles = await fetchProfiles(ids);
      if (profiles.length > 0) {
        const byId = new Map(profiles.map((p) => [p.userId, p]));
        const current = getState().memberships;
        applyRemoteMemberships(
          current.map((m) => {
            const p = byId.get(m.userId);
            if (!p) return m;
            return {
              ...m,
              displayName: p.displayName || m.displayName,
              avatarUrl: p.avatarUrl ?? m.avatarUrl,
            };
          })
        );
      }
    }
  } catch (e) {
    console.warn('profiles fetch failed', e);
  }

  const events = (sosRows as SosEventRow[] | null)?.map(mapSosEvent) ?? [];
  applyRemoteSosEvents(events);

  const mappedMessages = (messageRows as MessageRow[] | null)?.map(mapMessage) ?? [];
  applyRemoteMessages(mappedMessages);
  applyRemoteMarkers((markerRows as MarkerRow[] | null)?.map(mapMarker) ?? []);
  applyRemoteGpxTracks(
    ((routeRows as RouteOverlayRow[] | null) ?? [])
      .map(mapRouteOverlay)
      .filter((t): t is GpxTrack => t != null)
  );

  const { data: privateNotes, error: privErr } = await supabase
    .from('map_marker_private_notes')
    .select('marker_id, note');
  if (privErr) {
    console.warn('private marker notes fetch failed', privErr.message);
  } else {
    mergePrivateMarkerNotes(
      ((privateNotes as PrivateNoteRow[] | null) ?? []).map((n) => ({
        markerId: String(n.marker_id),
        note: n.note,
      }))
    );
  }

  const messageIds = mappedMessages.map((m) => Number(m.id)).filter((n) => Number.isFinite(n));
  if (messageIds.length > 0) {
    const { data: reads, error: readErr } = await supabase
      .from('message_reads')
      .select('message_id, user_id, party_id, read_at')
      .eq('party_id', partyId)
      .in('message_id', messageIds);
    if (readErr) {
      console.warn('message_reads fetch failed', readErr.message);
      applyRemoteMessageReads([]);
    } else {
      applyRemoteMessageReads((reads as MessageReadRow[] | null)?.map(mapMessageRead) ?? []);
    }
  } else {
    applyRemoteMessageReads([]);
  }

  const eventIds = events.map((e) => e.id);
  if (eventIds.length > 0) {
    const { data: acks, error: ackErr } = await supabase
      .from('sos_acknowledgements')
      .select('sos_event_id, user_id, acked_at')
      .in('sos_event_id', eventIds);
    if (ackErr) {
      console.warn('sos_acknowledgements fetch failed', ackErr.message);
    } else {
      applyRemoteAcknowledgements((acks as SosAckRow[] | null)?.map(mapAck) ?? []);
    }
  } else {
    applyRemoteAcknowledgements([]);
  }
}

export async function fetchPartySnapshot(partyId: string): Promise<void> {
  await fetchPartyRoster(partyId);
  await fetchPartyExtras(partyId);
}

let rosterInFlight = false;
let extrasInFlight = false;

/**
 * Background refreshes. Failing is normal with no signal, so these never
 * reject (an unhandled rejection helps nobody) and never overlap — on a slow
 * connection an 8 s poll would otherwise stack requests up.
 */
function refreshRoster(partyId: string): void {
  if (rosterInFlight) return;
  rosterInFlight = true;
  fetchPartyRoster(partyId)
    .catch((e) => console.warn('party roster refresh failed', e))
    .finally(() => {
      rosterInFlight = false;
    });
}

function refreshExtras(partyId: string): void {
  if (extrasInFlight) return;
  extrasInFlight = true;
  fetchPartyExtras(partyId)
    .catch((e) => console.warn('party extras refresh failed', e))
    .finally(() => {
      extrasInFlight = false;
    });
}

function clearSnapshotHelpers(): void {
  if (rosterPoll) {
    clearInterval(rosterPoll);
    rosterPoll = null;
  }
  if (snapshotPoll) {
    clearInterval(snapshotPoll);
    snapshotPoll = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
}

export async function startPartySync(partyId: string): Promise<void> {
  if (!hasSupabaseConfig()) return;
  if (channel && activePartyId === partyId && Date.now() - lastStartAt < 4000) {
    refreshRoster(partyId);
    return;
  }
  lastStartAt = Date.now();
  await stopPartySync();
  activePartyId = partyId;

  try {
    await fetchPartySnapshot(partyId);
  } catch (e) {
    // No signal is the normal case on a hill. Everything was torn down just
    // above, so bailing out here would leave nothing to bring the party back:
    // carry on and let the channel, the polls and the resume listener below
    // catch up once there is a connection again.
    console.warn('initial party snapshot failed — starting sync anyway', e);
  }
  // Stopped, or switched party, while the snapshot was in flight.
  if (activePartyId !== partyId) return;

  const supabase = getSupabase();
  channel = supabase
    .channel(`party:${partyId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'current_positions',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<PositionRow>;
          if (old.user_id) removeRemotePosition(old.user_id);
          return;
        }
        const row = payload.new as PositionRow;
        if (row?.user_id) applyRemotePosition(mapPosition(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'memberships',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        if (payload.eventType !== 'DELETE') {
          const row = payload.new as MembershipRow;
          if (row?.user_id && !row.left_at) {
            upsertRemoteMembership(mapMembership(row));
          }
        }
        if (activePartyId) refreshRoster(activePartyId);
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'sos_events',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') return;
        const row = payload.new as SosEventRow;
        if (row?.id) applyRemoteSosEvent(mapSosEvent(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'sos_acknowledgements',
      },
      (payload) => {
        const row = payload.new as SosAckRow;
        if (!row?.sos_event_id) return;
        applyRemoteAcknowledgement(mapAck(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        const row = payload.new as MessageRow;
        if (row?.id != null) applyRemoteMessage(mapMessage(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'message_reads',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        const row = payload.new as MessageReadRow;
        if (row?.message_id != null) applyRemoteMessageRead(mapMessageRead(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'map_markers',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<MarkerRow>;
          if (old.id) removeRemoteMarker(String(old.id));
          return;
        }
        const row = payload.new as MarkerRow;
        if (row?.id) applyRemoteMarker(mapMarker(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'parties',
        filter: `id=eq.${partyId}`,
      },
      (payload) => {
        const row = payload.new as PartyRow;
        if (row?.id) applyRemoteParty(mapParty(row));
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'route_overlays',
        filter: `party_id=eq.${partyId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<RouteOverlayRow>;
          if (old.id) removeRemoteGpxTrack(String(old.id));
          return;
        }
        const row = payload.new as RouteOverlayRow;
        if (!row?.id) return;
        const track = mapRouteOverlay(row);
        if (track) applyRemoteGpxTrack(track);
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void refreshRealtimeAuth();
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        console.warn('party realtime', status, '— refetching roster and reconnecting');
        if (activePartyId) {
          const id = activePartyId;
          refreshRoster(id);
          scheduleReconnect(id);
        }
      }
    });

  clearSnapshotHelpers();
  rosterPoll = setInterval(() => {
    if (activePartyId) refreshRoster(activePartyId);
  }, ROSTER_POLL_MS);
  snapshotPoll = setInterval(() => {
    if (activePartyId) refreshExtras(activePartyId);
  }, SNAPSHOT_POLL_MS);

  if (Platform.OS !== 'web') {
    const onAppState = (next: AppStateStatus) => {
      if (next !== 'active' || !activePartyId) return;
      const id = activePartyId;
      refreshRoster(id);
      refreshExtras(id);
      scheduleReconnect(id);
    };
    appStateSub = AppState.addEventListener('change', onAppState);
  }
}

function scheduleReconnect(partyId: string): void {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (activePartyId !== partyId) return;
    void startPartySync(partyId);
  }, 1200);
}

export async function stopPartySync(): Promise<void> {
  activePartyId = null;
  clearSnapshotHelpers();
  if (!channel) return;
  const closing = channel;
  channel = null;
  try {
    if (hasSupabaseConfig()) await getSupabase().removeChannel(closing);
  } catch (e) {
    console.warn('removing party channel failed', e);
  }
}
