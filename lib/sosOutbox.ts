/**
 * Durable outbox for SOS alarms.
 *
 * An SOS raised with no signal used to be a single insert that failed quietly
 * while the screen said "Your SOS is live". Now every alarm lands here first,
 * survives an app restart, and is retried until the server confirms it.
 *
 * The row id is generated on the phone, so a retry after a lost response is a
 * duplicate-key error rather than a second alarm (and a second push).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SosType } from '@/types/party';

const STORAGE_KEY = 'buddytracker.sosOutbox.v1';

export type PendingSos = {
  /** UUID, also the sos_events primary key. */
  id: string;
  partyId: string;
  userId: string;
  type: SosType;
  lat: number | null;
  lng: number | null;
  createdAt: number;
  /** Set when the user cancelled before the server confirmed the alarm. */
  resolvedAt: number | null;
};

/**
 * sent     — the server has it (or already had it).
 * retry    — no answer, or an answer that may change (offline, auth refresh).
 * rejected — the server will never accept this row; stop trying.
 */
export type SosSendOutcome = 'sent' | 'retry' | 'rejected';

export type SosSender = {
  insert: (sos: PendingSos) => Promise<SosSendOutcome>;
  /** Mark the row resolved if it exists. Succeeds when it does not. */
  resolve: (sos: PendingSos) => Promise<SosSendOutcome>;
};

export type DrainResult = {
  sent: string[];
  rejected: string[];
  remaining: number;
};

let memory: PendingSos[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
/** When true, skip AsyncStorage (unit tests under node:test). */
let memoryOnly = false;
let draining = false;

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
        const parsed = JSON.parse(raw) as PendingSos[];
        if (Array.isArray(parsed)) memory = parsed.filter((p) => p && typeof p.id === 'string');
      }
    } catch {
      memory = [];
    } finally {
      loaded = true;
    }
  })();
  return loadPromise;
}

async function persist(): Promise<void> {
  if (memoryOnly) return;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch (e) {
    // Still held in memory and retried while the app is alive.
    console.warn('sos outbox persist failed', e);
  }
}

/** RFC 4122 v4. Only needs to be unique, so Math.random is an acceptable fallback. */
export function newSosId(): string {
  const c = (
    globalThis as {
      crypto?: {
        randomUUID?: () => string;
        getRandomValues?: (a: Uint8Array) => Uint8Array;
      };
    }
  ).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();

  const b = new Uint8Array(16);
  if (typeof c?.getRandomValues === 'function') {
    c.getRandomValues(b);
  } else {
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  }
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Map a PostgREST / Postgres error onto what to do next. Deliberately
 * conservative: only errors that can never succeed give up, because giving up
 * on an alarm is worse than retrying one too often. A permission error is
 * retried — it is also what a briefly missing session looks like.
 */
export function classifySosError(
  error: { code?: string | null; message?: string | null } | null | undefined
): SosSendOutcome {
  if (!error) return 'sent';
  const code = error.code ?? '';
  // unique_violation: an earlier attempt landed and only its response was lost.
  if (code === '23505') return 'sent';
  // foreign_key_violation (party deleted), check_violation, invalid uuid text.
  if (code === '23503' || code === '23514' || code === '22P02') return 'rejected';
  return 'retry';
}

export async function addPendingSos(sos: PendingSos): Promise<void> {
  await ensureLoaded();
  if (memory.some((p) => p.id === sos.id)) return;
  memory = [...memory, sos];
  await persist();
}

export async function listPendingSos(): Promise<PendingSos[]> {
  await ensureLoaded();
  return [...memory];
}

/**
 * The user cancelled an alarm the server has not confirmed. Returns false when
 * it is no longer in the outbox (already delivered) — the caller then resolves
 * it on the server the normal way.
 */
export async function markPendingSosResolved(id: string, resolvedAt: number): Promise<boolean> {
  await ensureLoaded();
  if (!memory.some((p) => p.id === id)) return false;
  memory = memory.map((p) => (p.id === id ? { ...p, resolvedAt } : p));
  await persist();
  return true;
}

/**
 * The server has shown us these rows (Realtime or a snapshot), so they were
 * delivered. Entries the user has since cancelled stay, so the cancel is still
 * sent.
 */
export async function confirmSosDelivered(ids: string[]): Promise<void> {
  await ensureLoaded();
  if (ids.length === 0 || memory.length === 0) return;
  const next = memory.filter((p) => !(ids.includes(p.id) && p.resolvedAt == null));
  if (next.length === memory.length) return;
  memory = next;
  await persist();
}

export async function clearPendingSos(): Promise<void> {
  await ensureLoaded();
  if (memory.length === 0) return;
  memory = [];
  await persist();
}

/**
 * Try to deliver everything waiting for `partyId`. Entries for any other party
 * are dropped: an alarm for a trip you have left means nothing. Stops at the
 * first 'retry' — if one request cannot get through, the next will not either.
 */
export async function drainPendingSos(sender: SosSender, partyId: string): Promise<DrainResult> {
  await ensureLoaded();
  const result: DrainResult = { sent: [], rejected: [], remaining: memory.length };
  if (draining) return result;
  draining = true;

  try {
    if (memory.some((p) => p.partyId !== partyId)) {
      memory = memory.filter((p) => p.partyId === partyId);
      await persist();
    }

    for (const id of memory.map((p) => p.id)) {
      let entry = memory.find((p) => p.id === id);
      if (!entry) continue;

      let outcome: SosSendOutcome;
      if (entry.resolvedAt == null) {
        outcome = await sender.insert(entry);
        // Cancelled while the insert was in flight: follow it with the resolve.
        entry = memory.find((p) => p.id === id);
        if (outcome === 'sent' && entry && entry.resolvedAt != null) {
          outcome = await sender.resolve(entry);
        }
      } else {
        // Cancelled before it was confirmed. If an earlier attempt did land,
        // this resolves it; if not, there is nothing to resolve and it is done.
        outcome = await sender.resolve(entry);
      }

      if (outcome === 'retry') break;

      memory = memory.filter((p) => p.id !== id);
      await persist();
      if (outcome === 'sent') result.sent.push(id);
      else result.rejected.push(id);
    }
  } finally {
    draining = false;
    result.remaining = memory.length;
  }
  return result;
}

/** Test helper — reset in-memory state; skips AsyncStorage. */
export function _resetSosOutboxForTests(seed: PendingSos[] = []): void {
  memory = [...seed];
  loaded = true;
  loadPromise = null;
  memoryOnly = true;
  draining = false;
}
