/**
 * When this phone last actually heard from, or got something through to, the
 * server. The app used to show "Sync: Up to date" from a flag nothing ever
 * changed; this is what that line is now based on.
 */

type Listener = () => void;

let lastOkAt: number | null = null;
const listeners = new Set<Listener>();

/** Not heard from the server for this long on a live trip = "no signal". */
export const SYNC_STALE_MS = 2 * 60 * 1000;

/** Call when data arrives from the server or a write is confirmed by it. */
export function markServerOk(now = Date.now()): void {
  // Listeners re-render on a timer anyway; only wake them when it matters.
  const wasStale = lastOkAt == null || now - lastOkAt > SYNC_STALE_MS;
  lastOkAt = now;
  if (wasStale) for (const l of listeners) l();
}

export function resetSyncHealth(): void {
  lastOkAt = null;
  for (const l of listeners) l();
}

export function getLastServerOkAt(): number | null {
  return lastOkAt;
}

export function subscribeSyncHealth(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export type SyncSummary = { text: string; ok: boolean };

/** One honest line for the status screen. */
export function describeSync(opts: {
  live: boolean;
  queued: number;
  lastOkAt: number | null;
  now: number;
}): SyncSummary {
  const { live, queued, lastOkAt: at, now } = opts;
  if (!live) return { text: 'Not on a live trip', ok: true };
  const waiting = queued > 0 ? `${queued} update${queued === 1 ? '' : 's'} waiting to send` : null;
  if (at == null) {
    return { text: waiting ?? 'Connecting…', ok: false };
  }
  const age = Math.max(0, now - at);
  if (age > SYNC_STALE_MS) {
    const mins = Math.floor(age / 60_000);
    return {
      text: `No contact for ${mins} min${waiting ? ` · ${waiting}` : ''}`,
      ok: false,
    };
  }
  if (waiting) return { text: waiting, ok: false };
  const secs = Math.round(age / 1000);
  return { text: secs < 10 ? 'Up to date' : `Up to date · ${secs} s ago`, ok: true };
}
