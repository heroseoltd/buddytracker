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
  INITIAL_MARKERS,
  INITIAL_MESSAGES,
  MEMBERS,
  MEMBERSHIPS,
  PARTY,
  SELF_ID,
  memberName,
  pointOnRoute,
  pressureAtAltitude,
} from '@/lib/mockData';
import type {
  MapMarker,
  Membership,
  Message,
  Party,
  Position,
  SosAcknowledgement,
  SosEvent,
} from '@/types/party';

/** Wall-clock milliseconds per tick. */
const TICK_MS = 1000;

/**
 * Simulated seconds per tick. A real walk is far too slow to watch, and the
 * demo needs pins that visibly move and ages that visibly climb.
 */
const SIM_SECONDS_PER_TICK = 8;

export type StoreState = {
  now: number;
  party: Party;
  selfId: string;
  memberships: Membership[];
  positions: Record<string, Position>;
  messages: Message[];
  markers: MapMarker[];
  sosEvents: SosEvent[];
  acknowledgements: SosAcknowledgement[];
  /** False while the demo is pretending to be out of signal. */
  isOnline: boolean;
  /** Writes buffered by lib/queue.ts while offline. */
  queuedWrites: number;
};

type Listener = () => void;

// ---------------------------------------------------------------------------

const progress: Record<string, number> = {};
const lastFixAt: Record<string, number> = {};
let simElapsedSec = 0;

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

function initialState(): StoreState {
  const now = Date.now();

  for (const m of MEMBERS) {
    progress[m.membership.userId] = m.progress;
    lastFixAt[m.membership.userId] = now - m.staleForSec * 1000;
  }

  const positions: Record<string, Position> = {};
  for (const m of MEMBERS) {
    const id = m.membership.userId;
    positions[id] = buildPosition(id, lastFixAt[id]);
  }

  return {
    now,
    party: PARTY,
    selfId: SELF_ID,
    memberships: MEMBERSHIPS,
    positions,
    messages: [...INITIAL_MESSAGES],
    markers: [...INITIAL_MARKERS],
    sosEvents: [],
    acknowledgements: [],
    isOnline: true,
    queuedWrites: 0,
  };
}

let state: StoreState = initialState();
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

function set(patch: Partial<StoreState>) {
  state = { ...state, ...patch };
  emit();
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
  simElapsedSec += SIM_SECONDS_PER_TICK;
  const now = Date.now();
  const positions = { ...state.positions };

  for (const m of MEMBERS) {
    const id = m.membership.userId;
    if (m.frozen) continue;

    // Self only advances while sharing is on — pausing should visibly stop your
    // own pin, not just hide it from other people.
    const membership = state.memberships.find((x) => x.userId === id);
    if (id === state.selfId && membership && !membership.isSharing) continue;

    progress[id] = Math.min(1, progress[id] + m.pace * SIM_SECONDS_PER_TICK);

    // While offline nothing reaches the server, so everyone else's view of you
    // freezes and your own writes pile up in the queue.
    if (id !== state.selfId || state.isOnline) {
      lastFixAt[id] = now;
      positions[id] = buildPosition(id, now);
    }
  }

  const queued = state.isOnline ? 0 : state.queuedWrites + 1;
  set({ now, positions, queuedWrites: queued });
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
}

export function setOnline(isOnline: boolean) {
  // Coming back into signal flushes the backlog, which is the behaviour
  // lib/queue.ts will provide for real.
  set({ isOnline, queuedWrites: isOnline ? 0 : state.queuedWrites });
}

export function sendMessage(text: string, type: 'free_text' | 'preset' = 'free_text') {
  const trimmed = text.trim();
  if (!trimmed) return;

  set({
    messages: [
      ...state.messages,
      {
        id: `msg-${Date.now()}`,
        partyId: state.party.id,
        userId: state.selfId,
        text: trimmed,
        type,
        createdAt: Date.now(),
      },
    ],
  });
}

let ackTimers: ReturnType<typeof setTimeout>[] = [];

export function raiseSos() {
  const now = Date.now();
  const self = state.positions[state.selfId];
  const id = `sos-${now}`;

  const event: SosEvent = {
    id,
    partyId: state.party.id,
    userId: state.selfId,
    type: 'manual',
    lat: self?.lat ?? null,
    lng: self?.lng ?? null,
    resolvedAt: null,
    createdAt: now,
  };

  // The system message comes from here rather than from the caller — one
  // message per event, exactly as the database trigger produces.
  const systemMessage: Message = {
    id: `msg-sos-${now}`,
    partyId: state.party.id,
    userId: state.selfId,
    text: `${memberName(state.selfId)} triggered an SOS`,
    type: 'system',
    createdAt: now,
  };

  set({
    sosEvents: [...state.sosEvents, event],
    messages: [...state.messages, systemMessage],
  });

  // Acknowledgements trickle in the way they would over a patchy signal.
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
}

export function resolveSos(sosEventId: string) {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];

  set({
    sosEvents: state.sosEvents.map((e) =>
      e.id === sosEventId ? { ...e, resolvedAt: Date.now() } : e
    ),
  });
}

export function addMarker(marker: Omit<MapMarker, 'id' | 'partyId' | 'createdAt'>) {
  set({
    markers: [
      ...state.markers,
      { ...marker, id: `marker-${Date.now()}`, partyId: state.party.id, createdAt: Date.now() },
    ],
  });
}

/** Demo affordance — resets to the opening state without a reload. */
export function resetDemo() {
  for (const t of ackTimers) clearTimeout(t);
  ackTimers = [];
  simElapsedSec = 0;
  state = initialState();
  emit();
}
