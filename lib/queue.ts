/**
 * Durable offline write queue for position pings.
 *
 * Every location write lands here first (device clock as recordedAt). On
 * reconnect, flush: newest entry upserts current_positions; the full backlog
 * inserts into location_pings. Bounded — drop oldest beyond MAX_DEPTH.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { AltitudeSource } from '@/types/party';

const STORAGE_KEY = 'buddytracker.positionQueue.v1';
/** Cap so a multi-day offline walk cannot grow forever. */
export const MAX_QUEUE_DEPTH = 500;

export type QueuedPing = {
  id: string;
  partyId: string;
  userId: string;
  lat: number;
  lng: number;
  altitude: number | null;
  altitudeSource: AltitudeSource | null;
  pressureHpa: number | null;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  batteryLevel: number | null;
  /** Device clock at fix time — not flush time. */
  recordedAt: number;
};

export type FlushHandlers = {
  /** Upsert the single newest ping into current_positions. */
  upsertCurrent: (ping: QueuedPing) => Promise<void>;
  /** Insert the full backlog into location_pings (oldest first). */
  insertPings: (pings: QueuedPing[]) => Promise<void>;
};

let memory: QueuedPing[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
/** When true, skip AsyncStorage (unit tests under node:test). */
let memoryOnly = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  if (memoryOnly) {
    loaded = true;
    return;
  }
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as QueuedPing[];
        if (Array.isArray(parsed)) memory = parsed;
      }
    } catch {
      memory = [];
    } finally {
      loaded = true;
      emit();
    }
  })();
  return loadPromise;
}

async function persist(): Promise<void> {
  if (!memoryOnly) {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  }
  emit();
}

export function subscribeQueue(listener: () => void): () => void {
  listeners.add(listener);
  void ensureLoaded();
  return () => listeners.delete(listener);
}

export function getQueueDepthSync(): number {
  return memory.length;
}

export async function getQueueDepth(): Promise<number> {
  await ensureLoaded();
  return memory.length;
}

export async function peekQueue(): Promise<QueuedPing[]> {
  await ensureLoaded();
  return [...memory];
}

export async function enqueuePing(
  ping: Omit<QueuedPing, 'id'> & { id?: string }
): Promise<number> {
  await ensureLoaded();
  const entry: QueuedPing = {
    ...ping,
    id: ping.id ?? `ping-${ping.recordedAt}-${Math.random().toString(36).slice(2, 8)}`,
  };
  memory = [...memory, entry];
  if (memory.length > MAX_QUEUE_DEPTH) {
    memory = memory.slice(memory.length - MAX_QUEUE_DEPTH);
  }
  await persist();
  return memory.length;
}

/**
 * Drain the queue. Newest → upsertCurrent; all (oldest→newest) → insertPings.
 * Only clears local storage after both handlers succeed.
 */
export async function flushQueue(handlers: FlushHandlers): Promise<number> {
  await ensureLoaded();
  if (memory.length === 0) return 0;

  const batch = [...memory].sort((a, b) => a.recordedAt - b.recordedAt);
  const newest = batch[batch.length - 1];

  await handlers.insertPings(batch);
  await handlers.upsertCurrent(newest);

  const flushed = batch.length;
  memory = [];
  await persist();
  return flushed;
}

export async function clearQueue(): Promise<void> {
  await ensureLoaded();
  memory = [];
  await persist();
}

/** Test helper — reset in-memory state; skips AsyncStorage. */
export function _resetQueueForTests(seed: QueuedPing[] = []): void {
  memory = [...seed];
  loaded = true;
  loadPromise = null;
  memoryOnly = true;
}
