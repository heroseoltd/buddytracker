/**
 * In-memory store standing in for Supabase.
 *
 * The hooks in hooks/ read from here and nothing else. When the Supabase client
 * lands, this module is what gets replaced — the screens never learn where the
 * data came from.
 *
 * Two server-side rules from supabase/schema.sql are reproduced here on purpose,
 * so the demo behaves like the real thing rather than like a mock that will
 * later be contradicted:
 *
 *   - The SOS system message is written by the store, not by whoever pressed the
 *     button. In production that is the sos_posts_system_message trigger.
 *   - Acknowledgements are separate records keyed by member, so two arriving at
 *     once both survive.
 */

import {
  enqueuePing,
  flushQueue,
  getQueueDepthSync,
  subscribeQueue,
  type QueuedPing,
} from '@/lib/queue';
import {
  addPendingSos,
  classifySosError,
  clearPendingSos,
  confirmSosDelivered,
  drainPendingSos,
  listPendingSos,
  markPendingSosResolved,
  newSosId,
  type PendingSos,
  type SosSender,
} from '@/lib/sosOutbox';
import { markServerOk, resetSyncHealth } from '@/lib/syncHealth';
import { distanceM } from '@/lib/bearing';
import { shouldKeepGpsFix } from '@/lib/gpsFilter';
import {
  IDLE_PARTY,
  INITIAL_MARKERS,
  INITIAL_MESSAGES,
  LOCAL_SELF_ID,
  MEMBERS,
  MEMBERSHIPS,
  PARTY,
  SELF_ID,
  idleSelfMembership,
  memberName,
  pointOnRoute,
  pressureAtAltitude,
} from '@/lib/mockData';
import type {
  CommunityMarker,
  MapMarker,
  MemberStatus,
  Membership,
  Message,
  MessageRead,
  Party,
  PartyInvite,
  Position,
  SosAcknowledgement,
  SosEvent,
  SosType,
  TrailPoint,
} from '@/types/party';
import { userHashByte } from '@/lib/bleChatProtocol';
import { packTrackCoordinates, type GpxTrack } from '@/lib/gpx';

/** Wall-clock milliseconds per tick. */
const TICK_MS = 1000;

/**
 * Simulated seconds per tick. A real walk is far too slow to watch, and the
 * demo needs pins that visibly move and ages that visibly climb.
 */
const SIM_SECONDS_PER_TICK = 8;

/** Own crumbs: ~4–8 h at nav GPS (~2 s / 3 m). Others stay lighter on the map. */
const MAX_SELF_TRAIL_POINTS = 8_000;
const MAX_OTHER_TRAIL_POINTS = 400;

export type StoreState = {
  now: number;
  party: Party;
  selfId: string;
  memberships: Membership[];
  positions: Record<string, Position>;
  /** Append-only crumbs per user — what Mapbox draws as breadcrumb trails. */
  trails: Record<string, TrailPoint[]>;
  messages: Message[];
  /** Who has seen which chat message (party-scoped). */
  messageReads: MessageRead[];
  /** Incoming + outgoing pending party invites for this device user. */
  partyInvites: PartyInvite[];
  markers: MapMarker[];
  /** App-wide pins near the user (camps, water, …). */
  communityMarkers: CommunityMarker[];
  sosEvents: SosEvent[];
  acknowledgements: SosAcknowledgement[];
  /** False while the demo is pretending to be out of signal. */
  isOnline: boolean;
  /** Writes buffered by lib/queue.ts while offline. */
  queuedWrites: number;
  /** Local-only GPX overlays (not synced). */
  gpxTracks: GpxTrack[];
};

type Listener = () => void;

// ---------------------------------------------------------------------------

const progress: Record<string, number> = {};
const lastFixAt: Record<string, number> = {};
let simElapsedSec = 0;

function appendTrail(
  trails: Record<string, TrailPoint[]>,
  userId: string,
  point: TrailPoint
): Record<string, TrailPoint[]> {
  const prev = trails[userId] ?? [];
  const last = prev[prev.length - 1];
  // Skip near-duplicates so a paused pin doesn't thicken the line.
  if (
    last &&
    Math.abs(last.lat - point.lat) < 0.00002 &&
    Math.abs(last.lng - point.lng) < 0.00002
  ) {
    return trails;
  }
  // Teleport / bad seed (e.g. Scafell → real GPS): start a fresh trail.
  if (last && distanceM(last, point) > 5_000) {
    return { ...trails, [userId]: [point] };
  }
  if (
    last &&
    !shouldKeepGpsFix(
      { lat: last.lat, lng: last.lng, recordedAt: last.recordedAt, accuracy: last.accuracy },
      {
        lat: point.lat,
        lng: point.lng,
        recordedAt: point.recordedAt,
        accuracy: point.accuracy,
      }
    )
  ) {
    return trails;
  }
  const next = [...prev, point];
  const cap = userId === state.selfId ? MAX_SELF_TRAIL_POINTS : MAX_OTHER_TRAIL_POINTS;
  if (next.length > cap) next.splice(0, next.length - cap);
  return { ...trails, [userId]: next };
}

/**
 * Seed a trail from the car park up to the member's current progress so the
 * map shows a path immediately, not only crumbs from this session's ticks.
 */
function seedTrail(toProgress: number, now: number): TrailPoint[] {
  const clamped = Math.min(1, Math.max(0, toProgress));
  if (clamped <= 0) {
    const p = pointOnRoute(0);
    return [{ lat: p.lat, lng: p.lng, altitude: p.altitude, recordedAt: now }];
  }
  const steps = Math.max(2, Math.min(48, Math.ceil(clamped * 50)));
  const out: TrailPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * clamped;
    const p = pointOnRoute(t);
    out.push({
      lat: p.lat,
      lng: p.lng,
      altitude: p.altitude,
      recordedAt: now - (steps - i) * SIM_SECONDS_PER_TICK * 1000,
    });
  }
  return out;
}

function buildPosition(userId: string, at: number): Position {
  const spec = MEMBERS.find((m) => m.membership.userId === userId)!;
  const point = pointOnRoute(progress[userId]);

  return {
    partyId: PARTY.id,
    userId,
    lat: point.lat,
    lng: point.lng,
    altitude: point.altitude,
    altitudeSource: spec.hasBarometer ? 'barometer' : 'gps',
    // A device without a barometer reports no pressure at all — that absence is
    // what forces the GPS fallback in lib/altitude.ts.
    pressureHpa: spec.hasBarometer ? pressureAtAltitude(point.altitude) : null,
    accuracy: spec.hasBarometer ? 6 : 14,
    heading: point.heading,
    speed: spec.frozen ? 0 : 1.2,
    batteryLevel: spec.batteryLevel,
    updatedAt: at,
  };
}

function clearSimProgress() {
  for (const key of Object.keys(progress)) delete progress[key];
  for (const key of Object.keys(lastFixAt)) delete lastFixAt[key];
}

/** Scafell fixture — only after an explicit demo Start / Join without Supabase. */
function fixtureState(): StoreState {
  clearSimProgress();
  const now = Date.now();

  for (const m of MEMBERS) {
    progress[m.membership.userId] = m.progress;
    lastFixAt[m.membership.userId] = now - m.staleForSec * 1000;
  }

  const positions: Record<string, Position> = {};
  const trails: Record<string, TrailPoint[]> = {};
  for (const m of MEMBERS) {
    const id = m.membership.userId;
    positions[id] = buildPosition(id, lastFixAt[id]);
    trails[id] = seedTrail(progress[id], lastFixAt[id]);
  }

  return {
    now,
    party: PARTY,
    selfId: SELF_ID,
    memberships: MEMBERSHIPS,
    positions,
    trails,
    messages: [...INITIAL_MESSAGES],
    messageReads: [],
    partyInvites: [],
    markers: [...INITIAL_MARKERS],
    communityMarkers: [],
    sosEvents: [],
    acknowledgements: [],
    isOnline: true,
    queuedWrites: 0,
    gpxTracks: [],
  };
}

/** Solo map — not on a trip. Own GPS only; no party, chat, or fixture buddies. */
function idleState(): StoreState {
  clearSimProgress();
  const now = Date.now();
  return {
    now,
    party: IDLE_PARTY,
    selfId: LOCAL_SELF_ID,
    memberships: [idleSelfMembership(now)],
    positions: {},
    trails: {},
    messages: [],
    messageReads: [],
    partyInvites: [],
    markers: [],
    communityMarkers: [],
    sosEvents: [],
    acknowledgements: [],
    isOnline: true,
    queuedWrites: 0,
    gpxTracks: [],
  };
}

let state: StoreState = idleState();
const listeners = new Set<Listener>();

/**
 * When true, the store is bound to a real Supabase party — fixture buddies and
 * the Scafell route script no longer run.
 */
let liveParty = false;

/**
 * Explicit offline demo trip (Scafell fixture). Distinct from idle — Start a
 * trip without Supabase keys is the only way in.
 */
let fixtureDemo = false;

/** Bumps on enter/leave so in-flight session writes cannot clobber a newer trip. */
let sessionEpoch = 0;

export function isLiveParty(): boolean {
  return liveParty;
}

/** Live Supabase party or the explicit Scafell demo — never the idle map. */
export function isOnTrip(): boolean {
  return liveParty || fixtureDemo;
}

/** Demo stand-in for location_pings until Supabase flush is wired. */
const flushedPings: QueuedPing[] = [];

function emit() {
  for (const l of listeners) l();
}

function set(patch: Partial<StoreState>) {
  state = { ...state, ...patch };
  emit();
}

function syncQueueDepth() {
  set({ queuedWrites: getQueueDepthSync() });
}

subscribeQueue(() => {
  syncQueueDepth();
});

function positionToQueued(pos: Position): Omit<QueuedPing, 'id'> {
  return {
    partyId: pos.partyId,
    userId: pos.userId,
    lat: pos.lat,
    lng: pos.lng,
    altitude: pos.altitude,
    altitudeSource: pos.altitudeSource,
    pressureHpa: pos.pressureHpa,
    accuracy: pos.accuracy,
    heading: pos.heading,
    speed: pos.speed,
    batteryLevel: pos.batteryLevel,
    recordedAt: pos.updatedAt,
  };
}

/** Called by mock flush handlers in lib/backend.ts */
export function applyFlushedPing(ping: QueuedPing): void {
  set({
    positions: {
      ...state.positions,
      [ping.userId]: {
        partyId: ping.partyId,
        userId: ping.userId,
        lat: ping.lat,
        lng: ping.lng,
        altitude: ping.altitude,
        altitudeSource: ping.altitudeSource,
        pressureHpa: ping.pressureHpa,
        accuracy: ping.accuracy,
        heading: ping.heading,
        speed: ping.speed,
        batteryLevel: ping.batteryLevel,
        updatedAt: ping.recordedAt,
      },
    },
    trails: appendTrail(state.trails, ping.userId, {
      lat: ping.lat,
      lng: ping.lng,
      altitude: ping.altitude,
      recordedAt: ping.recordedAt,
      accuracy: ping.accuracy,
    }),
  });
}

export function recordFlushedPings(pings: QueuedPing[]): void {
  flushedPings.push(...pings);
}

export function getFlushedPingCount(): number {
  return flushedPings.length;
}

export async function flushPositionQueue(): Promise<number> {
  const { getFlushHandlers } = await import('@/lib/backend');
  const handlers = await getFlushHandlers();
  const n = await flushQueue(handlers);
  syncQueueDepth();
  if (n > 0) markServerOk();
  // A flush that got through means there is signal: send any waiting alarm now
  // rather than on the next timer tick. This is also the only retry path while
  // the app is backgrounded, where JS timers are paused.
  void retryPendingSos();
  return n;
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getState(): StoreState {
  return state;
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

let timer: ReturnType<typeof setInterval> | null = null;

function tick() {
  if (!fixtureDemo) {
    // Idle or live trip: keep relative ages fresh without the Scafell script.
    const next = Date.now();
    if (next - state.now < 15_000) return;
    set({ now: next });
    return;
  }

  simElapsedSec += SIM_SECONDS_PER_TICK;
  const now = Date.now();
  const positions = { ...state.positions };
  let trails = state.trails;
  let selfPing: Position | null = null;

  for (const m of MEMBERS) {
    const id = m.membership.userId;
    if (m.frozen) continue;

    // Self only advances while sharing is on — pausing should visibly stop your
    // own pin, not just hide it from other people.
    const membership = state.memberships.find((x) => x.userId === id);
    if (id === state.selfId && membership && !membership.isSharing) continue;

    // Device GPS takes over self movement when active (see lib/location.ts).
    if (id === state.selfId && deviceGpsActive) continue;

    progress[id] = Math.min(1, progress[id] + m.pace * SIM_SECONDS_PER_TICK);

    // Buddies always update locally in the fixture demo. Self goes through the
    // durable queue so offline behaviour matches production.
    if (id !== state.selfId) {
      lastFixAt[id] = now;
      positions[id] = buildPosition(id, now);
      trails = appendTrail(trails, id, {
        lat: positions[id].lat,
        lng: positions[id].lng,
        altitude: positions[id].altitude,
        recordedAt: now,
      });
    } else {
      const local = buildPosition(id, now);
      selfPing = local;
      // Optimistic local display while the queue holds the write.
      positions[id] = local;
      trails = appendTrail(trails, id, {
        lat: local.lat,
        lng: local.lng,
        altitude: local.altitude,
        recordedAt: now,
      });
    }
  }

  set({ now, positions, trails });

  if (selfPing) {
    void (async () => {
      await enqueuePing(positionToQueued(selfPing!));
      if (state.isOnline) {
        await flushPositionQueue();
      } else {
        syncQueueDepth();
      }
    })();
  }
}

/** When true, the Scafell script no longer moves self — GPS does. */
let deviceGpsActive = false;
/** Pause the recorded breadcrumb (AllTrails-style) without hiding you from the party. */
let trailRecordingPaused = false;

export function setDeviceGpsActive(active: boolean) {
  deviceGpsActive = active;
}

export function setTrailRecordingPaused(paused: boolean) {
  trailRecordingPaused = paused;
}

export function isTrailRecordingPaused(): boolean {
  return trailRecordingPaused;
}

/**
 * Apply a live GPS fix for the signed-in user: trail + durable queue.
 */
export async function ingestSelfFix(fix: {
  lat: number;
  lng: number;
  altitude: number | null;
  altitudeSource: Position['altitudeSource'];
  pressureHpa: number | null;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  batteryLevel: number | null;
  recordedAt?: number;
}): Promise<void> {
  const recordedAt = fix.recordedAt ?? Date.now();
  const prev = state.positions[state.selfId];
  if (
    !shouldKeepGpsFix(
      prev
        ? {
            lat: prev.lat,
            lng: prev.lng,
            recordedAt: prev.updatedAt,
            accuracy: prev.accuracy,
          }
        : null,
      {
        lat: fix.lat,
        lng: fix.lng,
        recordedAt,
        accuracy: fix.accuracy,
      }
    )
  ) {
    return;
  }

  const pos: Position = {
    partyId: state.party.id,
    userId: state.selfId,
    lat: fix.lat,
    lng: fix.lng,
    altitude: fix.altitude,
    altitudeSource: fix.altitudeSource,
    pressureHpa: fix.pressureHpa,
    accuracy: fix.accuracy,
    heading: fix.heading,
    speed: fix.speed,
    batteryLevel: fix.batteryLevel,
    updatedAt: recordedAt,
  };

  set({
    now: Date.now(),
    positions: { ...state.positions, [state.selfId]: pos },
    trails: trailRecordingPaused
      ? state.trails
      : appendTrail(state.trails, state.selfId, {
          lat: pos.lat,
          lng: pos.lng,
          altitude: pos.altitude,
          recordedAt,
          accuracy: pos.accuracy,
        }),
  });

  void import('@/lib/lastKnownLocation').then(({ saveLastKnownFix }) =>
    saveLastKnownFix({
      lat: pos.lat,
      lng: pos.lng,
      altitude: pos.altitude,
      accuracy: pos.accuracy,
      heading: pos.heading,
      recordedAt,
    })
  );

  if (!isOnTrip()) return;

  await enqueuePing(positionToQueued(pos));
  if (state.isOnline) {
    await flushPositionQueue();
  } else {
    syncQueueDepth();
  }
}

/**
 * Seed the map from a cached / last-known fix without waiting on a fresh GPS
 * lock. Does not enqueue a server write (stale crumb).
 */
export function seedSelfPositionFromCache(fix: {
  lat: number;
  lng: number;
  altitude?: number | null;
  accuracy?: number | null;
  heading?: number | null;
  recordedAt?: number;
}): void {
  const recordedAt = fix.recordedAt ?? Date.now();
  const existing = state.positions[state.selfId];
  // Never replace a newer local/GPS fix with an older crumb.
  if (existing && existing.updatedAt >= recordedAt) return;
  const pos: Position = {
    partyId: state.party.id,
    userId: state.selfId,
    lat: fix.lat,
    lng: fix.lng,
    altitude: fix.altitude ?? null,
    altitudeSource: 'gps',
    pressureHpa: null,
    accuracy: fix.accuracy ?? null,
    heading: fix.heading ?? null,
    speed: null,
    batteryLevel: null,
    updatedAt: recordedAt,
  };
  set({
    now: Date.now(),
    positions: { ...state.positions, [state.selfId]: pos },
  });
}

export function startSimulation(): () => void {
  if (timer) return () => {};
  timer = setInterval(tick, TICK_MS);
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export function setSharing(isSharing: boolean) {
  set({
    memberships: state.memberships.map((m) =>
      m.userId === state.selfId ? { ...m, isSharing } : m
    ),
  });

  if (!liveParty) return;
  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { error } = await getSupabase()
        .from('memberships')
        .update({ is_sharing: isSharing })
        .eq('party_id', state.party.id)
        .eq('user_id', state.selfId);
      if (error) console.warn('is_sharing update failed', error.message);
    } catch (e) {
      console.warn('is_sharing update failed', e);
    }
  })();
}

export function setMemberStatus(status: MemberStatus | null) {
  set({
    memberships: state.memberships.map((m) =>
      m.userId === state.selfId ? { ...m, status } : m
    ),
  });

  const labels: Record<MemberStatus, string> = {
    resting: 'Resting',
    at_camp: 'At camp',
    going_ahead: 'Going ahead',
    turning_back: 'Turning back',
  };
  if (status) {
    sendMessage(labels[status], 'preset');
  }

  if (!liveParty) return;
  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { error } = await getSupabase()
        .from('memberships')
        .update({ status })
        .eq('party_id', state.party.id)
        .eq('user_id', state.selfId);
      if (error) console.warn('status update failed', error.message);
    } catch (e) {
      console.warn('status update failed', e);
    }
  })();
}

export function addGpxTrack(track: GpxTrack) {
  const local: GpxTrack = {
    ...track,
    partyId: liveParty ? state.party.id : track.partyId ?? null,
    userId: liveParty ? state.selfId : track.userId ?? null,
    createdAt: track.createdAt ?? Date.now(),
  };
  set({ gpxTracks: [...state.gpxTracks.filter((t) => t.id !== local.id), local] });

  if (!liveParty) return;

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { error, data } = await getSupabase()
        .from('route_overlays')
        .insert({
          party_id: state.party.id,
          user_id: state.selfId,
          name: local.name,
          coordinates: packTrackCoordinates(local),
        })
        .select('id, created_at')
        .single();
      if (error || !data) {
        console.warn('route_overlays insert failed', error?.message);
        return;
      }
      const id = String(data.id);
      set({
        gpxTracks: state.gpxTracks.map((t) =>
          t.id === local.id
            ? {
                ...t,
                id,
                partyId: state.party.id,
                userId: state.selfId,
                createdAt: new Date(data.created_at as string).getTime(),
              }
            : t
        ),
      });
    } catch (e) {
      console.warn('route_overlays insert failed', e);
    }
  })();
}

export function clearGpxTracks() {
  if (!liveParty) {
    set({ gpxTracks: [] });
    return;
  }

  const mine = state.gpxTracks.filter(
    (t) => t.userId === state.selfId || t.id.startsWith('gpx-')
  );
  const keep = state.gpxTracks.filter((t) => !mine.some((m) => m.id === t.id));
  set({ gpxTracks: keep });

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const remoteIds = mine.map((t) => t.id).filter((id) => !id.startsWith('gpx-'));
      if (remoteIds.length === 0) return;
      const { error } = await getSupabase().from('route_overlays').delete().in('id', remoteIds);
      if (error) console.warn('route_overlays delete failed', error.message);
    } catch (e) {
      console.warn('route_overlays delete failed', e);
    }
  })();
}

export function applyRemoteGpxTracks(tracks: GpxTrack[]): void {
  if (!liveParty) return;
  set({ gpxTracks: tracks, now: Date.now() });
}

export function applyRemoteGpxTrack(track: GpxTrack): void {
  if (!liveParty) return;
  if (track.partyId && track.partyId !== state.party.id) return;
  const others = state.gpxTracks.filter((t) => t.id !== track.id);
  set({ gpxTracks: [...others, track], now: Date.now() });
}

export function removeRemoteGpxTrack(id: string): void {
  set({ gpxTracks: state.gpxTracks.filter((t) => t.id !== id), now: Date.now() });
}

/** Pull own location_pings into the local trail (own-rows RLS). */
export async function hydrateSelfTrailFromPings(): Promise<void> {
  if (!liveParty) return;
  try {
    const { getSupabase } = await import('@/lib/supabase');
    const since = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    const { data, error } = await getSupabase()
      .from('location_pings')
      .select('lat, lng, altitude, accuracy, recorded_at')
      .eq('party_id', state.party.id)
      .eq('user_id', state.selfId)
      .gte('recorded_at', since)
      .order('recorded_at', { ascending: true })
      .limit(MAX_SELF_TRAIL_POINTS);
    if (error || !data?.length) return;

    const points: TrailPoint[] = data.map((row) => ({
      lat: row.lat as number,
      lng: row.lng as number,
      altitude: (row.altitude as number | null) ?? null,
      accuracy: (row.accuracy as number | null) ?? null,
      recordedAt: new Date(row.recorded_at as string).getTime(),
    }));

    let trails = { ...state.trails };
    for (const p of points) {
      trails = appendTrail(trails, state.selfId, p);
    }
    set({ trails });
  } catch (e) {
    console.warn('hydrateSelfTrailFromPings failed', e);
  }
}

/**
 * Leave the live party (RPC) and return to idle — not the Scafell fixture.
 * Caller should navigate to onboarding afterward.
 */
export async function leaveParty(): Promise<void> {
  if (liveParty) {
    try {
      const { leavePartyRemote } = await import('@/lib/supabase');
      await leavePartyRemote(state.party.id);
    } catch (e) {
      console.warn('leave_party failed', e);
    }
  } else {
    try {
      const { hasSupabaseConfig, fetchActiveMembership, leavePartyRemote } = await import(
        '@/lib/supabase'
      );
      if (hasSupabaseConfig()) {
        const remote = await fetchActiveMembership();
        if (remote) await leavePartyRemote(remote.partyId);
      }
    } catch (e) {
      console.warn('leave leftover membership failed', e);
    }
  }
  resetToIdle();
}

export async function deleteMyData(): Promise<void> {
  if (liveParty) {
    try {
      const { deleteMyDataRemote } = await import('@/lib/supabase');
      await deleteMyDataRemote();
    } catch (e) {
      console.warn('delete_my_data failed', e);
      throw e;
    }
  }
  resetToIdle();
}

export function setOnline(isOnline: boolean) {
  set({ isOnline });
  if (isOnline) {
    void flushPositionQueue();
  } else {
    syncQueueDepth();
  }
}

export function sendMessage(text: string, type: 'free_text' | 'preset' = 'free_text') {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (!isOnTrip()) return;

  const tempId = `msg-${Date.now()}`;
  const local: Message = {
    id: tempId,
    partyId: state.party.id,
    userId: state.selfId,
    text: trimmed,
    type,
    createdAt: Date.now(),
    via: state.isOnline ? 'net' : 'ble',
  };

  set({ messages: [...state.messages, local] });

  // Nearby BLE — best-effort when the session is running (foreground).
  void import('@/lib/bleChat')
    .then(({ broadcastBleMessage, getBleChatStatus }) => {
      if (!getBleChatStatus().active) return;
      return broadcastBleMessage({ text: trimmed, type });
    })
    .catch(() => {});

  // Fixture party: buddies "read" after a short delay so the dots are demoable.
  if (!liveParty) {
    const others = state.memberships.filter(
      (m) => m.userId !== state.selfId && m.leftAt == null
    );
    others.forEach((m, i) => {
      setTimeout(() => {
        applyLocalMessageRead({
          messageId: tempId,
          userId: m.userId,
          partyId: state.party.id,
          readAt: Date.now(),
        });
      }, 1200 + i * 900);
    });
    return;
  }

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { data, error } = await getSupabase()
        .from('messages')
        .insert({
          party_id: state.party.id,
          user_id: state.selfId,
          text: trimmed,
          type,
        })
        .select('id, created_at')
        .single();
      if (error || !data) {
        console.warn('messages insert failed', error?.message);
        return;
      }
      set({
        messages: state.messages.map((m) =>
          m.id === tempId
            ? {
                ...m,
                id: String(data.id),
                createdAt: new Date(data.created_at as string).getTime(),
                via: 'net',
              }
            : m
        ),
      });
    } catch (e) {
      console.warn('messages insert failed', e);
    }
  })();
}

function isServerMessageId(id: string): boolean {
  return /^\d+$/.test(id);
}

function applyLocalMessageRead(read: MessageRead): void {
  const already = state.messageReads.some(
    (r) => r.messageId === read.messageId && r.userId === read.userId
  );
  if (already) return;
  set({
    messageReads: [...state.messageReads, read],
    now: Date.now(),
  });
}

/**
 * Mark every other member's chat messages as read by me (Chat tab open).
 * Server ids only go to Supabase; fixture / optimistic ids stay local.
 */
export function markMessagesRead(): void {
  const selfId = state.selfId;
  const partyId = state.party.id;
  const unread = state.messages.filter(
    (m) =>
      m.type !== 'system' &&
      m.userId != null &&
      m.userId !== selfId &&
      !state.messageReads.some((r) => r.messageId === m.id && r.userId === selfId)
  );
  if (unread.length === 0) return;

  const now = Date.now();
  const added: MessageRead[] = unread.map((m) => ({
    messageId: m.id,
    userId: selfId,
    partyId,
    readAt: now,
  }));
  set({
    messageReads: [...state.messageReads, ...added],
    now,
  });

  if (!liveParty) return;

  const rows = added
    .filter((r) => isServerMessageId(r.messageId))
    .map((r) => ({
      message_id: Number(r.messageId),
      user_id: r.userId,
      party_id: r.partyId,
    }));
  if (rows.length === 0) return;

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { error } = await getSupabase().from('message_reads').upsert(rows, {
        onConflict: 'message_id,user_id',
        ignoreDuplicates: true,
      });
      if (error) console.warn('message_reads upsert failed', error.message);
    } catch (e) {
      console.warn('message_reads upsert failed', e);
    }
  })();
}

export function applyRemoteMessageReads(reads: MessageRead[]): void {
  if (!liveParty) return;
  set({ messageReads: reads, now: Date.now() });
}

export function applyRemoteMessageRead(read: MessageRead): void {
  if (!liveParty) return;
  if (read.partyId !== state.party.id) return;
  applyLocalMessageRead(read);
}

export function applyRemotePartyInvites(invites: PartyInvite[]): void {
  set({ partyInvites: invites, now: Date.now() });
}

export function applyRemotePartyInvite(invite: PartyInvite): void {
  const others = state.partyInvites.filter((i) => i.id !== invite.id);
  if (invite.status !== 'pending') {
    set({ partyInvites: others, now: Date.now() });
    return;
  }
  set({ partyInvites: [invite, ...others], now: Date.now() });
}

export function removePartyInvite(inviteId: string): void {
  set({
    partyInvites: state.partyInvites.filter((i) => i.id !== inviteId),
    now: Date.now(),
  });
}

/** Replace the chat transcript from a remote fetch. */
export function applyRemoteMessages(messages: Message[]): void {
  if (!liveParty) return;
  markServerOk();
  set({ messages, now: Date.now() });
}

export function applyRemoteMessage(msg: Message): void {
  if (liveParty && msg.partyId !== state.party.id) return;
  if (!liveParty && msg.partyId !== state.party.id) return;

  if (state.messages.some((m) => m.id === msg.id)) return;

  // Drop matching optimistic local bubble (temp id) for the same send.
  const withoutOptimistic = state.messages.filter((m) => {
    if (!m.id.startsWith('msg-') && !m.id.startsWith('ble-')) return true;
    return !(m.userId === msg.userId && m.text === msg.text && m.type === msg.type);
  });

  set({ messages: [...withoutOptimistic, msg], now: Date.now() });
}

/** Resolve a BLE user-hash to a party member id when possible. */
export function userIdForBleHash(hash: number): string | null {
  for (const m of state.memberships) {
    if (userHashByte(m.userId) === hash) return m.userId;
  }
  return null;
}

let ackTimers: ReturnType<typeof setTimeout>[] = [];

export function raiseSos(type: SosType = 'manual') {
  if (!isOnTrip()) return;
  const now = Date.now();
  const self = state.positions[state.selfId];
  // Live alarms use a real UUID as the row id, so a retry cannot create a second one.
  const id = liveParty ? newSosId() : `sos-${now}`;

  const event: SosEvent = {
    id,
    partyId: state.party.id,
    userId: state.selfId,
    type,
    lat: self?.lat ?? null,
    lng: self?.lng ?? null,
    resolvedAt: null,
    createdAt: now,
  };

  const raiserName =
    state.memberships.find((m) => m.userId === state.selfId)?.displayName ??
    memberName(state.selfId);

  const systemText =
    type === 'no_movement'
      ? `${raiserName} has not moved — check-in raised an SOS`
      : `${raiserName} triggered an SOS`;

  // The system message comes from here rather than from the caller — one
  // message per event, exactly as the database trigger produces.
  const systemMessage: Message = {
    id: `msg-sos-${now}`,
    partyId: state.party.id,
    userId: state.selfId,
    text: systemText,
    type: 'system',
    createdAt: now,
  };

  if (liveParty) {
    // System chat message comes from the DB trigger — don't duplicate locally.
    // Shown as 'pending' until the server confirms it: with no signal the party
    // has not been alerted, and the screen must not say otherwise.
    set({
      sosEvents: [...state.sosEvents, { ...event, delivery: 'pending' }],
    });
    void addPendingSos({
      id,
      partyId: event.partyId,
      userId: event.userId,
      type,
      lat: event.lat,
      lng: event.lng,
      createdAt: now,
      resolvedAt: null,
    })
      .catch((e) => console.warn('sos outbox add failed', e))
      .then(() => retryPendingSos());
    return;
  }

  set({
    sosEvents: [...state.sosEvents, event],
    messages: [...state.messages, systemMessage],
  });

  // Fixture demo only — fake acknowledgements trickle in.
  const others = MEMBERS.filter(
    (m) => m.membership.userId !== state.selfId && !m.frozen
  );
  others.forEach((m, i) => {
    ackTimers.push(
      setTimeout(() => acknowledgeSos(id, m.membership.userId), 2500 + i * 3000)
    );
  });
}

export function acknowledgeSos(sosEventId: string, userId: string = state.selfId) {
  const already = state.acknowledgements.some(
    (a) => a.sosEventId === sosEventId && a.userId === userId
  );
  if (already) return;

  set({
    acknowledgements: [
      ...state.acknowledgements,
      { sosEventId, userId, ackedAt: Date.now() },
    ],
  });

  if (liveParty && userId === state.selfId) {
    void (async () => {
      try {
        const { getSupabase } = await import('@/lib/supabase');
        const { error } = await getSupabase().from('sos_acknowledgements').insert({
          sos_event_id: sosEventId,
          user_id: userId,
        });
        if (error) console.warn('sos_acknowledgements insert failed', error.message);
      } catch (e) {
        console.warn('sos_acknowledgements insert failed', e);
      }
    })();
  }
}

export function resolveSos(sosEventId: string) {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];

  const resolvedAt = Date.now();
  const wasUndelivered =
    state.sosEvents.find((e) => e.id === sosEventId)?.delivery === 'pending';
  set({
    sosEvents: state.sosEvents.map((e) =>
      e.id === sosEventId ? { ...e, resolvedAt } : e
    ),
  });

  if (!liveParty) return;

  const resolveOnServer = async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { error } = await getSupabase()
        .from('sos_events')
        .update({ resolved_at: new Date(resolvedAt).toISOString() })
        .eq('id', sosEventId);
      if (error) console.warn('sos_events resolve failed', error.message);
    } catch (e) {
      console.warn('sos_events resolve failed', e);
    }
  };

  if (wasUndelivered) {
    // Cancelling an alarm the server never confirmed: record it in the outbox
    // so it is not sent later — or, if an earlier attempt did land, so it gets
    // resolved there.
    void markPendingSosResolved(sosEventId, resolvedAt)
      .then((stillWaiting) => (stillWaiting ? retryPendingSos() : resolveOnServer()))
      .catch((e) => console.warn('sos cancel failed', e));
    return;
  }

  void resolveOnServer();
}

const SOS_RETRY_MIN_MS = 5_000;
const SOS_RETRY_MAX_MS = 30_000;
let sosRetryTimer: ReturnType<typeof setTimeout> | null = null;
let sosRetryDelayMs = SOS_RETRY_MIN_MS;

function stopSosRetry(): void {
  if (sosRetryTimer) clearTimeout(sosRetryTimer);
  sosRetryTimer = null;
  sosRetryDelayMs = SOS_RETRY_MIN_MS;
}

function scheduleSosRetry(): void {
  if (sosRetryTimer) return;
  sosRetryTimer = setTimeout(() => {
    sosRetryTimer = null;
    void retryPendingSos();
  }, sosRetryDelayMs);
  sosRetryDelayMs = Math.min(sosRetryDelayMs * 2, SOS_RETRY_MAX_MS);
}

function pendingToEvent(p: PendingSos): SosEvent {
  return {
    id: p.id,
    partyId: p.partyId,
    userId: p.userId,
    type: p.type,
    lat: p.lat,
    lng: p.lng,
    resolvedAt: p.resolvedAt,
    createdAt: p.createdAt,
    delivery: 'pending',
  };
}

/**
 * Send any alarm still waiting in the outbox, and keep trying until it is
 * through. Safe to call at any time and from anywhere; never rejects.
 */
export async function retryPendingSos(): Promise<void> {
  if (!liveParty) return;
  const partyId = state.party.id;
  const epoch = sessionEpoch;

  try {
    const pending = await listPendingSos();
    if (epoch !== sessionEpoch) return;
    if (pending.length === 0) {
      stopSosRetry();
      return;
    }

    // After an app restart the alarm exists only in the outbox: show it again.
    const missing = pending.filter(
      (p) => p.partyId === partyId && !state.sosEvents.some((e) => e.id === p.id)
    );
    if (missing.length > 0) {
      set({ sosEvents: [...state.sosEvents, ...missing.map(pendingToEvent)] });
    }

    const { getSupabase } = await import('@/lib/supabase');
    const supabase = getSupabase();
    const sender: SosSender = {
      insert: async (p) => {
        try {
          const { error } = await supabase.from('sos_events').insert({
            id: p.id,
            party_id: p.partyId,
            user_id: p.userId,
            type: p.type,
            lat: p.lat,
            lng: p.lng,
          });
          if (error) console.warn('sos_events insert failed', error.message);
          return classifySosError(error);
        } catch (e) {
          console.warn('sos_events insert failed', e);
          return 'retry';
        }
      },
      resolve: async (p) => {
        try {
          const { error } = await supabase
            .from('sos_events')
            .update({ resolved_at: new Date(p.resolvedAt ?? Date.now()).toISOString() })
            .eq('id', p.id);
          if (error) console.warn('sos_events resolve failed', error.message);
          return error ? 'retry' : 'sent';
        } catch (e) {
          console.warn('sos_events resolve failed', e);
          return 'retry';
        }
      },
    };

    const result = await drainPendingSos(sender, partyId);
    if (epoch !== sessionEpoch) return;

    if (result.sent.length > 0 || result.rejected.length > 0) {
      set({
        sosEvents: state.sosEvents.map((e) => {
          if (result.sent.includes(e.id)) {
            const { delivery: _delivered, ...rest } = e;
            return rest;
          }
          if (result.rejected.includes(e.id)) return { ...e, delivery: 'failed' as const };
          return e;
        }),
        now: Date.now(),
      });
    }

    if (result.remaining > 0) scheduleSosRetry();
    else stopSosRetry();
  } catch (e) {
    console.warn('sos retry failed', e);
    if (epoch === sessionEpoch) scheduleSosRetry();
  }
}

/** Replace SOS events from a remote fetch. */
/**
 * A local alarm the server has not confirmed must survive a remote refresh,
 * and so must a local cancel that has not reached the server yet.
 */
function keepsLocalSos(local: SosEvent, remote: SosEvent | undefined): boolean {
  if (local.delivery === 'failed') return !remote;
  if (local.delivery !== 'pending') return false;
  return !remote || local.resolvedAt != null;
}

export function applyRemoteSosEvents(events: SosEvent[]): void {
  if (!liveParty) return;
  const remoteById = new Map(events.map((e) => [e.id, e]));
  const kept = state.sosEvents.filter((e) => keepsLocalSos(e, remoteById.get(e.id)));
  const keptIds = new Set(kept.map((e) => e.id));
  set({
    sosEvents: [...events.filter((e) => !keptIds.has(e.id)), ...kept],
    now: Date.now(),
  });
  // Anything the server lists was delivered, whatever happened to the response.
  void confirmSosDelivered(events.map((e) => e.id)).catch(() => {});
}

export function applyRemoteSosEvent(event: SosEvent): void {
  if (!liveParty) return;
  if (event.partyId !== state.party.id) return;
  void confirmSosDelivered([event.id]).catch(() => {});
  const local = state.sosEvents.find((e) => e.id === event.id);
  if (local && keepsLocalSos(local, event)) return;
  const others = state.sosEvents.filter((e) => e.id !== event.id);
  set({ sosEvents: [...others, event], now: Date.now() });
}

export function applyRemoteAcknowledgements(acks: SosAcknowledgement[]): void {
  if (!liveParty) return;
  set({ acknowledgements: acks, now: Date.now() });
}

export function applyRemoteAcknowledgement(ack: SosAcknowledgement): void {
  if (!liveParty) return;
  if (!state.sosEvents.some((e) => e.id === ack.sosEventId)) return;
  const already = state.acknowledgements.some(
    (a) => a.sosEventId === ack.sosEventId && a.userId === ack.userId
  );
  if (already) return;
  set({
    acknowledgements: [...state.acknowledgements, ack],
    now: Date.now(),
  });
}

export type AddMarkerInput = {
  type: MapMarker['type'];
  note: string | null;
  noteHidden: boolean;
  lat: number;
  lng: number;
  userId?: string | null;
  /** Local photo URI — shown immediately; uploaded after insert in live mode. */
  localImageUri?: string | null;
  localImageMime?: string | null;
  /** Also publish to the app-wide community map (camps etc.). */
  shareGlobally?: boolean;
  /** Meet-here rally deadline (ms). */
  rallyAt?: number | null;
};

export function addMarker(marker: AddMarkerInput) {
  const note = marker.note?.trim() || null;
  const tempId = `marker-${Date.now()}`;
  const local: MapMarker = {
    id: tempId,
    partyId: state.party.id,
    userId: marker.userId ?? state.selfId,
    type: marker.type,
    note,
    noteHidden: Boolean(marker.noteHidden && note),
    imageUrl: marker.localImageUri ?? null,
    imagePath: null,
    lat: marker.lat,
    lng: marker.lng,
    createdAt: Date.now(),
    rallyAt: marker.rallyAt ?? null,
  };

  set({ markers: [...state.markers, local] });

  if (marker.shareGlobally) {
    void publishCommunityMarker({
      type: marker.type,
      note: local.noteHidden ? null : note,
      lat: marker.lat,
      lng: marker.lng,
      localImageUri: marker.localImageUri,
      localImageMime: marker.localImageMime,
    });
  }

  if (!liveParty) return;

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { deleteMarkerImage, publicMarkerImageUrl, uploadMarkerImage } = await import(
        '@/lib/markerImages'
      );
      const supabase = getSupabase();
      const sharedNote = local.noteHidden ? null : note;

      const { data, error } = await supabase
        .from('map_markers')
        .insert({
          party_id: state.party.id,
          user_id: state.selfId,
          type: local.type,
          note: sharedNote,
          note_hidden: local.noteHidden,
          lat: local.lat,
          lng: local.lng,
          rally_at: local.rallyAt != null ? new Date(local.rallyAt).toISOString() : null,
        })
        .select('id, created_at')
        .single();
      if (error || !data) {
        console.warn('map_markers insert failed', error?.message);
        return;
      }

      const id = String(data.id);
      if (local.noteHidden && note) {
        const { error: privErr } = await supabase.from('map_marker_private_notes').insert({
          marker_id: id,
          user_id: state.selfId,
          note,
        });
        if (privErr) console.warn('private note insert failed', privErr.message);
      }

      let imagePath: string | null = null;
      let imageUrl = local.imageUrl;
      if (marker.localImageUri) {
        try {
          imagePath = await uploadMarkerImage({
            partyId: state.party.id,
            markerId: id,
            uri: marker.localImageUri,
            mimeType: marker.localImageMime,
          });
          const { error: imgErr } = await supabase
            .from('map_markers')
            .update({ image_path: imagePath })
            .eq('id', id);
          if (imgErr) {
            console.warn('map_markers image_path update failed', imgErr.message);
            await deleteMarkerImage(imagePath);
            imagePath = null;
          } else {
            imageUrl = publicMarkerImageUrl(imagePath) ?? imageUrl;
          }
        } catch (e) {
          console.warn('marker image upload failed', e);
        }
      }

      set({
        markers: state.markers.map((m) =>
          m.id === tempId
            ? {
                ...m,
                id,
                userId: state.selfId,
                note,
                noteHidden: local.noteHidden,
                imagePath,
                imageUrl,
                createdAt: new Date(data.created_at as string).getTime(),
              }
            : m
        ),
      });
    } catch (e) {
      console.warn('map_markers insert failed', e);
    }
  })();
}

export function deleteMarker(markerId: string) {
  const existing = state.markers.find((m) => m.id === markerId);
  if (!existing) return;

  set({ markers: state.markers.filter((m) => m.id !== markerId) });

  if (!liveParty || markerId.startsWith('marker-')) return;

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { deleteMarkerImage } = await import('@/lib/markerImages');
      await deleteMarkerImage(existing.imagePath);
      const { error } = await getSupabase().from('map_markers').delete().eq('id', markerId);
      if (error) console.warn('map_markers delete failed', error.message);
    } catch (e) {
      console.warn('map_markers delete failed', e);
    }
  })();
}

export type PartyBriefInput = {
  briefNotes: string | null;
  meetAt: number | null;
  returnBy: number | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
};

/** Optimistic local brief; live parties require network (RPC). */
export function updatePartyBrief(brief: PartyBriefInput): { ok: true } | { ok: false; reason: string } {
  if (liveParty && !state.isOnline) {
    return { ok: false, reason: 'Need a signal to save the trip brief for the party.' };
  }

  const next = {
    ...state.party,
    briefNotes: brief.briefNotes?.trim() || null,
    meetAt: brief.meetAt,
    returnBy: brief.returnBy,
    emergencyContactName: brief.emergencyContactName?.trim() || null,
    emergencyContactPhone: brief.emergencyContactPhone?.trim() || null,
  };
  set({ party: next });

  if (!liveParty) return { ok: true };

  void (async () => {
    try {
      const { getSupabase } = await import('@/lib/supabase');
      const { data, error } = await getSupabase().rpc('set_party_brief', {
        p_party_id: state.party.id,
        p_brief_notes: next.briefNotes,
        p_meet_at: next.meetAt != null ? new Date(next.meetAt).toISOString() : null,
        p_return_by: next.returnBy != null ? new Date(next.returnBy).toISOString() : null,
        p_emergency_contact_name: next.emergencyContactName,
        p_emergency_contact_phone: next.emergencyContactPhone,
      });
      if (error) {
        console.warn('set_party_brief failed', error.message);
        return;
      }
      if (data) applyRemoteParty(mapPartyRow(data as PartyRow));
    } catch (e) {
      console.warn('set_party_brief failed', e);
    }
  })();

  return { ok: true };
}

type PartyRow = {
  id: string;
  name: string;
  invite_code: string;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  brief_notes?: string | null;
  meet_at?: string | null;
  return_by?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
};

function mapPartyRow(row: PartyRow): Party {
  return {
    id: String(row.id),
    name: row.name,
    inviteCode: row.invite_code,
    createdBy: row.created_by ?? state.selfId,
    createdAt: new Date(row.created_at).getTime(),
    expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null,
    briefNotes: row.brief_notes ?? null,
    meetAt: row.meet_at ? new Date(row.meet_at).getTime() : null,
    returnBy: row.return_by ? new Date(row.return_by).getTime() : null,
    emergencyContactName: row.emergency_contact_name ?? null,
    emergencyContactPhone: row.emergency_contact_phone ?? null,
  };
}

export function applyRemoteParty(party: Party): void {
  if (liveParty && party.id !== state.party.id) return;
  set({
    party: {
      ...state.party,
      ...party,
      // Keep invite code from local if remote omits (shouldn't).
      inviteCode: party.inviteCode || state.party.inviteCode,
    },
    now: Date.now(),
  });
  persistCurrentSession();
}

/**
 * Drop a Meet-here rally pin (replacing this user's previous live rally) and nudge chat.
 */
export function callRally(opts: {
  lat: number;
  lng: number;
  /** Minutes from now; null = meet now. */
  minutes: number | null;
  note?: string | null;
}) {
  const rallyAt =
    opts.minutes != null && opts.minutes > 0
      ? Date.now() + opts.minutes * 60_000
      : Date.now();

  const note =
    opts.note?.trim() ||
    (opts.minutes != null && opts.minutes > 0
      ? `Rally · meet in ${opts.minutes} min`
      : 'Rally · meet here now');

  // One live rally per caller.
  const stale = state.markers.filter(
    (m) =>
      m.userId === state.selfId &&
      m.type === 'meet_here' &&
      m.rallyAt != null &&
      m.rallyAt >= Date.now() - 60_000
  );
  for (const m of stale) deleteMarker(m.id);

  addMarker({
    type: 'meet_here',
    note,
    noteHidden: false,
    lat: opts.lat,
    lng: opts.lng,
    rallyAt,
  });

  sendMessage(note, 'preset');
}

/** Merge author-only private notes onto markers after a remote fetch. */
export function mergePrivateMarkerNotes(notes: Array<{ markerId: string; note: string }>): void {
  if (!liveParty || notes.length === 0) return;
  const byId = new Map(notes.map((n) => [n.markerId, n.note]));
  set({
    markers: state.markers.map((m) => {
      const privateNote = byId.get(m.id);
      if (!privateNote) return m;
      return { ...m, note: privateNote, noteHidden: true };
    }),
    now: Date.now(),
  });
}

export function applyRemoteMarkers(markers: MapMarker[]): void {
  if (!liveParty) return;
  set({ markers, now: Date.now() });
}

export function applyCommunityMarkers(markers: CommunityMarker[]): void {
  set({ communityMarkers: markers, now: Date.now() });
}

export async function refreshNearbyCommunityMarkers(
  lat: number,
  lng: number
): Promise<void> {
  if (!liveParty) return;
  try {
    const { fetchNearbyCommunityMarkers } = await import('@/lib/communityMarkers');
    const markers = await fetchNearbyCommunityMarkers(lat, lng);
    applyCommunityMarkers(markers);
  } catch (e) {
    console.warn('community markers fetch failed', e);
  }
}

async function publishCommunityMarker(opts: {
  type: MapMarker['type'];
  note: string | null;
  lat: number;
  lng: number;
  localImageUri?: string | null;
  localImageMime?: string | null;
}): Promise<void> {
  const tempId = `community-${Date.now()}`;
  const optimistic: CommunityMarker = {
    id: tempId,
    userId: state.selfId,
    type: opts.type,
    note: opts.note,
    imageUrl: opts.localImageUri ?? null,
    imagePath: null,
    lat: opts.lat,
    lng: opts.lng,
    createdAt: Date.now(),
  };
  set({ communityMarkers: [optimistic, ...state.communityMarkers] });

  if (!liveParty) return;

  try {
    const { insertCommunityMarker } = await import('@/lib/communityMarkers');
    const saved = await insertCommunityMarker({
      userId: state.selfId,
      type: opts.type,
      note: opts.note,
      lat: opts.lat,
      lng: opts.lng,
      localImageUri: opts.localImageUri,
      localImageMime: opts.localImageMime,
    });
    set({
      communityMarkers: state.communityMarkers.map((m) => (m.id === tempId ? saved : m)),
    });
  } catch (e) {
    console.warn('community marker insert failed', e);
    set({
      communityMarkers: state.communityMarkers.filter((m) => m.id !== tempId),
    });
  }
}

export function deleteCommunityMarker(markerId: string) {
  const existing = state.communityMarkers.find((m) => m.id === markerId);
  if (!existing) return;
  set({ communityMarkers: state.communityMarkers.filter((m) => m.id !== markerId) });
  if (!liveParty || markerId.startsWith('community-')) return;
  void (async () => {
    try {
      const { deleteCommunityMarker: del } = await import('@/lib/communityMarkers');
      await del(markerId);
    } catch (e) {
      console.warn('community marker delete failed', e);
    }
  })();
}

/** Update profile name (+ optional avatar) and mirror into party membership. */
export async function updateMyProfile(opts: {
  displayName: string;
  localAvatarUri?: string | null;
  localAvatarMime?: string | null;
}): Promise<{ avatarUrl: string | null; displayName: string }> {
  const name = opts.displayName.trim().slice(0, 40);
  if (!name) throw new Error('Name required');
  // Remember it for the next trip you start or join.
  void import('@/lib/myName').then(({ setMyName }) => setMyName(name));

  let avatarUrl: string | null =
    state.memberships.find((m) => m.userId === state.selfId)?.avatarUrl ?? null;

  // Show the picked photo on the map immediately while upload runs.
  if (opts.localAvatarUri) {
    avatarUrl = opts.localAvatarUri;
    set({
      memberships: state.memberships.map((m) =>
        m.userId === state.selfId ? { ...m, displayName: name, avatarUrl } : m
      ),
      now: Date.now(),
    });
  }

  const { hasSupabaseConfig } = await import('@/lib/supabase');
  if (hasSupabaseConfig() && liveParty) {
    const { uploadAvatar, upsertMyProfile } = await import('@/lib/profiles');
    const { getSupabase } = await import('@/lib/supabase');
    const { errorMessage } = await import('@/lib/format');

    let avatarPath: string | undefined;
    let avatarError: string | null = null;
    if (opts.localAvatarUri) {
      try {
        avatarPath = await uploadAvatar({
          userId: state.selfId,
          uri: opts.localAvatarUri,
          mimeType: opts.localAvatarMime,
        });
      } catch (e) {
        avatarError = errorMessage(e, 'Avatar upload failed');
        avatarPath = undefined;
      }
    }

    const profile = await upsertMyProfile({
      userId: state.selfId,
      displayName: name,
      ...(avatarPath !== undefined ? { avatarPath } : {}),
    });
    // Prefer the public (cache-busted) URL once upload succeeded.
    if (profile.avatarUrl) avatarUrl = profile.avatarUrl;
    else if (!opts.localAvatarUri) avatarUrl = profile.avatarUrl ?? avatarUrl;

    if (liveParty) {
      const { error } = await getSupabase()
        .from('memberships')
        .update({ display_name: name })
        .eq('party_id', state.party.id)
        .eq('user_id', state.selfId);
      if (error) console.warn('membership display_name update failed', error.message);
    }

    set({
      memberships: state.memberships.map((m) =>
        m.userId === state.selfId ? { ...m, displayName: name, avatarUrl } : m
      ),
      now: Date.now(),
    });

    if (avatarError) {
      throw new Error(`Name saved, but photo failed: ${avatarError}`);
    }
    return { avatarUrl, displayName: name };
  }

  if (opts.localAvatarUri) {
    avatarUrl = opts.localAvatarUri;
  }

  set({
    memberships: state.memberships.map((m) =>
      m.userId === state.selfId ? { ...m, displayName: name, avatarUrl } : m
    ),
    now: Date.now(),
  });
  return { avatarUrl, displayName: name };
}

export function applyRemoteMarker(marker: MapMarker): void {
  if (!liveParty) return;
  if (marker.partyId !== state.party.id) return;

  const mergeAuthorFields = (incoming: MapMarker, prior: MapMarker | undefined): MapMarker => {
    if (!prior) return incoming;
    return {
      ...incoming,
      // Keep author-only note / local preview URL if the remote row redacted them.
      note: incoming.note ?? (prior.userId === state.selfId ? prior.note : null),
      imageUrl: incoming.imageUrl ?? prior.imageUrl,
      imagePath: incoming.imagePath ?? prior.imagePath,
    };
  };

  const existing = state.markers.find((m) => m.id === marker.id);
  if (existing) {
    set({
      markers: state.markers.map((m) =>
        m.id === marker.id ? mergeAuthorFields(marker, m) : m
      ),
      now: Date.now(),
    });
    return;
  }

  const optimistic = state.markers.find(
    (m) =>
      m.id.startsWith('marker-') &&
      m.userId === marker.userId &&
      m.type === marker.type &&
      Math.abs(m.lat - marker.lat) < 1e-7 &&
      Math.abs(m.lng - marker.lng) < 1e-7
  );
  const withoutOptimistic = state.markers.filter((m) => m.id !== optimistic?.id);
  set({
    markers: [...withoutOptimistic, mergeAuthorFields(marker, optimistic)],
    now: Date.now(),
  });
}

export function removeRemoteMarker(markerId: string): void {
  if (!liveParty) return;
  if (!state.markers.some((m) => m.id === markerId)) return;
  set({
    markers: state.markers.filter((m) => m.id !== markerId),
    now: Date.now(),
  });
}

/**
 * Replace membership list from a remote fetch.
 * Keep any existing avatarUrl when the incoming row has none (memberships
 * table has no avatar column — profiles overlay fills it after).
 */
export function applyRemoteMemberships(memberships: Membership[]): void {
  if (!liveParty) return;
  markServerOk();
  const prevById = new Map(state.memberships.map((m) => [m.userId, m]));
  const merged = memberships.map((m) => {
    const prev = prevById.get(m.userId);
    if (prev?.avatarUrl && !m.avatarUrl) {
      return { ...m, avatarUrl: prev.avatarUrl };
    }
    return m;
  });
  set({ memberships: merged, now: Date.now() });
  persistCurrentSession();
  void import('@/lib/contacts').then(({ rememberPartyMembers }) =>
    rememberPartyMembers({
      selfId: state.selfId,
      partyId: state.party.id,
      partyName: state.party.name,
      members: merged.map((m) => ({ userId: m.userId, displayName: m.displayName })),
    })
  );
}

/** Merge one membership row from Realtime so a joiner appears before the fat snapshot. */
export function upsertRemoteMembership(membership: Membership): void {
  if (!liveParty) return;
  if (membership.partyId !== state.party.id) return;
  const prev = state.memberships.find((m) => m.userId === membership.userId);
  const next: Membership =
    prev?.avatarUrl && !membership.avatarUrl
      ? { ...membership, avatarUrl: prev.avatarUrl }
      : membership;
  set({
    memberships: [...state.memberships.filter((m) => m.userId !== membership.userId), next],
    now: Date.now(),
  });
}

/** Show a pin as soon as a position arrives, even if the roster event is late. */
export function ensureMemberStub(opts: { partyId: string; userId: string }): void {
  if (!liveParty) return;
  if (opts.partyId !== state.party.id) return;
  if (state.memberships.some((m) => m.userId === opts.userId)) return;
  set({
    memberships: [
      ...state.memberships,
      {
        partyId: opts.partyId,
        userId: opts.userId,
        displayName: 'Buddy',
        role: 'member',
        isSharing: true,
        status: null,
        avatarUrl: null,
        joinedAt: Date.now(),
        leftAt: null,
      },
    ],
    now: Date.now(),
  });
}

/** Merge one remote current_positions row into local state. */
export function applyRemotePosition(pos: Position): void {
  if (!liveParty) return;
  markServerOk();
  if (pos.partyId !== state.party.id) return;

  // Our GPS (and last-known) is the source of truth for self. A roster poll
  // echoing an older current_positions row was parking the pin at the last
  // successful upload — which is why ending the trip and starting a new one
  // (empty server row → seed from lastKnown) looked like a GPS fix.
  if (pos.userId === state.selfId) {
    const local = state.positions[state.selfId];
    if (local && local.updatedAt >= pos.updatedAt) return;
    if (deviceGpsActive) return;
  }

  const known = state.memberships.some((m) => m.userId === pos.userId);
  set({
    now: Date.now(),
    positions: { ...state.positions, [pos.userId]: pos },
    trails: appendTrail(state.trails, pos.userId, {
      lat: pos.lat,
      lng: pos.lng,
      altitude: pos.altitude,
      recordedAt: pos.updatedAt,
      accuracy: pos.accuracy,
    }),
  });

  // Joiner's first ping can arrive before memberships Realtime — pin them now.
  if (!known) {
    ensureMemberStub({ partyId: pos.partyId, userId: pos.userId });
    void import('@/lib/partySync').then(({ fetchPartyRoster }) =>
      fetchPartyRoster(state.party.id)
    );
  }
}

export function removeRemotePosition(userId: string): void {
  if (!liveParty) return;
  if (userId === state.selfId) return;
  const positions = { ...state.positions };
  delete positions[userId];
  const trails = { ...state.trails };
  delete trails[userId];
  set({ positions, trails, now: Date.now() });
}

/**
 * Bind the in-memory store to a real Supabase party after create/join/restore.
 * Clears fixture buddies so the map only shows live members.
 */
export function enterLiveParty(opts: {
  partyId: string;
  inviteCode: string;
  partyName: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedAt?: number;
  /** Re-open an existing trip after process death — keep the offline queue. */
  restore?: boolean;
}): void {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];
  liveParty = true;
  fixtureDemo = false;
  trailRecordingPaused = false;
  sessionEpoch += 1;
  flushedPings.length = 0;

  const now = Date.now();
  const joinedAt = opts.joinedAt ?? now;
  // Do not seed the Scafell demo route — that draws a blue line across the
  // country when real GPS arrives, and parks web joiners in the Lakes forever.
  // Positions appear once device / browser geolocation reports a fix.

  const keptInvites = state.partyInvites;
  state = {
    now,
    party: {
      id: opts.partyId,
      name: opts.partyName,
      inviteCode: opts.inviteCode,
      createdBy: opts.userId,
      createdAt: joinedAt,
      expiresAt: joinedAt + 48 * 60 * 60 * 1000,
      briefNotes: null,
      meetAt: null,
      returnBy: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
    },
    selfId: opts.userId,
    memberships: [
      {
        partyId: opts.partyId,
        userId: opts.userId,
        displayName: opts.displayName,
        role: opts.role,
        isSharing: true,
        status: null,
        avatarUrl: null,
        joinedAt,
        leftAt: null,
      },
    ],
    positions: {},
    trails: {},
    messages: [],
    messageReads: [],
    partyInvites: keptInvites,
    markers: [],
    communityMarkers: [],
    sosEvents: [],
    acknowledgements: [],
    isOnline: true,
    queuedWrites: 0,
    gpxTracks: [],
  };
  emit();
  persistCurrentSession();

  void (async () => {
    const { loadLastKnownFix } = await import('@/lib/lastKnownLocation');
    const cached = await loadLastKnownFix();
    if (cached) seedSelfPositionFromCache(cached);
    if (!opts.restore) {
      const { clearQueue } = await import('@/lib/queue');
      await clearQueue();
      syncQueueDepth();
    } else {
      syncQueueDepth();
    }
    // Each step stands alone: with no signal the first two fail, and that must
    // not stop GPS tracking or the Bluetooth fallback from starting.
    try {
      const { startPartySync } = await import('@/lib/partySync');
      await startPartySync(opts.partyId);
    } catch (e) {
      console.warn('party sync failed to start', e);
    }
    try {
      await hydrateSelfTrailFromPings();
    } catch (e) {
      console.warn('trail hydrate failed', e);
    }
    // Fresh trip: take a GPS lock now. Restore skips this so a background
    // location task that called restoreLiveParty does not stop/restart itself.
    if (!opts.restore) {
      try {
        const { resumeLocationTracking } = await import('@/lib/location');
        await resumeLocationTracking();
      } catch (e) {
        console.warn('location tracking failed to start', e);
      }
    }
    await startLivePartyBle();
    void retryPendingSos();
  })();
}

async function startLivePartyBle(): Promise<void> {
  if (!liveParty) return;
  try {
    const { startBleChat } = await import('@/lib/bleChat');
    const { messageFromBle } = await import('@/lib/bleChatProtocol');
    const partyId = state.party.id;
    const userId = state.selfId;
    await startBleChat({
      partyId,
      userId,
      handlers: {
        onMessage: (msg) => {
          const resolved = userIdForBleHash(msg.userHash) ?? `nearby-${msg.userHash}`;
          applyRemoteMessage(
            messageFromBle({
              partyId,
              userId: resolved,
              text: msg.text,
              type: msg.type,
            })
          );
        },
      },
    });
  } catch (e) {
    console.warn('BLE nearby chat failed to start', e);
  }
}

/** Call when the app returns to the foreground — BLE scan dies in the background. */
export async function restartLivePartyBle(): Promise<void> {
  if (!liveParty) return;
  try {
    const { stopBleChat } = await import('@/lib/bleChat');
    await stopBleChat();
  } catch {
    /* ignore */
  }
  await startLivePartyBle();
}

function persistCurrentSession(): void {
  if (!liveParty) return;
  const epoch = sessionEpoch;
  const self = state.memberships.find((m) => m.userId === state.selfId);
  const payload = {
    partyId: state.party.id,
    inviteCode: state.party.inviteCode,
    partyName: state.party.name,
    userId: state.selfId,
    displayName: self?.displayName ?? 'Buddy',
    role: (self?.role === 'owner' ? 'owner' : 'member') as 'owner' | 'member',
    joinedAt: self?.joinedAt ?? Date.now(),
  };
  void (async () => {
    if (sessionEpoch !== epoch) return;
    const { saveLivePartySession } = await import('@/lib/livePartySession');
    if (sessionEpoch !== epoch) return;
    await saveLivePartySession(payload);
  })();
}

let restoreInFlight: Promise<boolean> | null = null;

/**
 * Re-bind a live trip after Android/iOS kills the process (common on Pixel when
 * switching apps). Local session first so the map comes back offline; server
 * membership is the source of truth when reachable.
 */
export function restoreLiveParty(): Promise<boolean> {
  if (liveParty) return Promise.resolve(true);
  if (!restoreInFlight) {
    restoreInFlight = restoreLivePartyInner().finally(() => {
      restoreInFlight = null;
    });
  }
  return restoreInFlight;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function restoreLivePartyInner(): Promise<boolean> {
  if (liveParty) return true;
  const { hasSupabaseConfig, fetchActiveMembership } = await import('@/lib/supabase');
  if (!hasSupabaseConfig()) return false;

  const { loadLivePartySession, clearLivePartySession } = await import(
    '@/lib/livePartySession'
  );
  const local = await loadLivePartySession();
  if (!local) {
    // Server membership without a local session is leftover — do not auto-start.
    return false;
  }

  let fetched = false;
  let remote: Awaited<ReturnType<typeof fetchActiveMembership>> = null;
  try {
    remote = await withTimeout(fetchActiveMembership(), 5000);
    fetched = true;
  } catch (e) {
    console.warn('restore membership fetch failed', e);
  }

  // Server said this device is not on a trip — drop the stale local session.
  if (fetched && !remote) {
    await clearLivePartySession();
    return false;
  }

  const session = remote ?? local;
  enterLiveParty({ ...session, restore: true });
  return true;
}

/**
 * Leave any trip and return to the idle map. GPS crumbs and GPX overlays stay
 * on this phone. The Scafell fixture is not loaded.
 */
export function resetToIdle() {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];
  resetSyncHealth();
  // An unsent alarm belongs to the trip being left; it must not fire later.
  stopSosRetry();
  void clearPendingSos().catch(() => {});
  simElapsedSec = 0;
  deviceGpsActive = false;
  trailRecordingPaused = false;
  liveParty = false;
  fixtureDemo = false;
  sessionEpoch += 1;
  flushedPings.length = 0;
  void import('@/lib/bleChat').then(({ stopBleChat }) => stopBleChat());
  void import('@/lib/partySync').then(({ stopPartySync }) => stopPartySync());
  void import('@/lib/livePartySession').then(({ clearLivePartySession }) =>
    clearLivePartySession()
  );
  void import('@/lib/backgroundLocation').then(({ stopBackgroundLocationUpdates }) =>
    stopBackgroundLocationUpdates()
  );
  const keptInvites = state.partyInvites;
  const keptGpx = state.gpxTracks;
  const keptCommunity = state.communityMarkers;
  const selfPos = state.positions[state.selfId];
  const selfTrail = state.trails[state.selfId] ?? [];
  const localName =
    state.memberships.find((m) => m.userId === state.selfId)?.displayName?.trim() || 'You';
  const localAvatar =
    state.memberships.find((m) => m.userId === state.selfId)?.avatarUrl ?? null;

  state = {
    ...idleState(),
    partyInvites: keptInvites,
    gpxTracks: keptGpx,
    communityMarkers: keptCommunity,
  };
  if (localName && localName !== 'You') {
    state = {
      ...state,
      memberships: state.memberships.map((m) =>
        m.userId === LOCAL_SELF_ID ? { ...m, displayName: localName, avatarUrl: localAvatar } : m
      ),
    };
  } else if (localAvatar) {
    state = {
      ...state,
      memberships: state.memberships.map((m) =>
        m.userId === LOCAL_SELF_ID ? { ...m, avatarUrl: localAvatar } : m
      ),
    };
  }
  if (selfPos) {
    state = {
      ...state,
      positions: {
        [LOCAL_SELF_ID]: {
          ...selfPos,
          partyId: IDLE_PARTY.id,
          userId: LOCAL_SELF_ID,
        },
      },
      trails: {
        [LOCAL_SELF_ID]: selfTrail.map((p) => ({ ...p })),
      },
    };
  }
  void import('@/lib/queue').then(({ clearQueue }) => clearQueue().then(() => syncQueueDepth()));
  emit();
  void bindIdleIdentity();
}

/**
 * When idle, use the real anon user id so party invites and profile match
 * the device account instead of `local-self`.
 */
export async function bindIdleIdentity(): Promise<void> {
  if (isOnTrip()) return;
  const { hasSupabaseConfig, ensureAnonSession } = await import('@/lib/supabase');
  if (!hasSupabaseConfig()) return;
  let userId: string;
  try {
    userId = await ensureAnonSession();
  } catch (e) {
    console.warn('bind idle identity failed', e);
    return;
  }
  if (isOnTrip()) return;
  if (!userId || state.selfId === userId) return;

  const oldId = state.selfId;
  const pos = state.positions[oldId];
  const trail = state.trails[oldId] ?? [];
  const selfMem = state.memberships.find((m) => m.userId === oldId);
  const membership: Membership = {
    ...(selfMem ?? idleSelfMembership(Date.now())),
    partyId: IDLE_PARTY.id,
    userId,
  };
  set({
    selfId: userId,
    memberships: [membership],
    positions: pos
      ? { [userId]: { ...pos, userId, partyId: IDLE_PARTY.id } }
      : {},
    trails: trail.length ? { [userId]: trail } : {},
  });
}

/** Profile button — same as leaving: idle map, not the Scafell fixture. */
export function resetDemo() {
  resetToIdle();
}

/** Explicit Start / Join without Supabase — Scafell fixture as a demo trip. */
export function enterFixtureDemo() {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];
  simElapsedSec = 0;
  deviceGpsActive = false;
  trailRecordingPaused = false;
  liveParty = false;
  fixtureDemo = true;
  sessionEpoch += 1;
  flushedPings.length = 0;
  void import('@/lib/bleChat').then(({ stopBleChat }) => stopBleChat());
  void import('@/lib/partySync').then(({ stopPartySync }) => stopPartySync());
  void import('@/lib/livePartySession').then(({ clearLivePartySession }) =>
    clearLivePartySession()
  );
  const keptInvites = state.partyInvites;
  state = { ...fixtureState(), partyInvites: keptInvites };
  void import('@/lib/queue').then(({ clearQueue }) => clearQueue().then(() => syncQueueDepth()));
  emit();
}
