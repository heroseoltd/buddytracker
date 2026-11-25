/**
 * No-movement check-in: if you stop moving for too long, ask whether you're OK,
 * then optionally raise a no_movement SOS.
 *
 * Intentional stops (Resting / At camp status) pause the timer so you aren't
 * nudged while stopped on purpose.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { distanceM } from '@/lib/bearing';
import { isCheckInPausedByStatus } from '@/lib/memberStatus';
import { getState, isOnTrip, raiseSos, setMemberStatus, subscribe } from '@/lib/store';
import type { MemberStatus, Position } from '@/types/party';

const STORAGE_KEY = 'buddytracker.checkIn.v1';

export type CheckInSettings = {
  enabled: boolean;
  /** Minutes of stillness before the prompt. */
  timeoutMinutes: number;
};

const DEFAULTS: CheckInSettings = {
  enabled: false,
  timeoutMinutes: 30,
};

/** Metres of movement that counts as "still moving". */
const MOVE_THRESHOLD_M = 20;
/** m/s above which we treat as moving even without displacement. */
const SPEED_THRESHOLD = 0.35;
/** After the prompt opens, auto-raise SOS if the user does not respond. */
const ESCALATE_AFTER_MS = 5 * 60_000;

type Listener = () => void;

let settings: CheckInSettings = { ...DEFAULTS };
let lastMovedAt = Date.now();
let lastPos: Position | null = null;
let promptOpen = false;
let promptOpenedAt = 0;
let loaded = false;
let tickTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<Listener>();

type CheckInSnapshot = {
  settings: CheckInSettings;
  lastMovedAt: number;
  promptOpen: boolean;
  msUntilPrompt: number | null;
  /** True when Resting / At camp — check-in will not fire. */
  pausedByStatus: boolean;
  pauseStatus: MemberStatus | null;
};

/** Cached for useSyncExternalStore — must be referentially stable between emits. */
let snapshot: CheckInSnapshot = {
  settings,
  lastMovedAt,
  promptOpen,
  msUntilPrompt: null,
  pausedByStatus: false,
  pauseStatus: null,
};

function selfStatus(): MemberStatus | null {
  const state = getState();
  return state.memberships.find((m) => m.userId === state.selfId)?.status ?? null;
}

function refreshSnapshot() {
  const status = selfStatus();
  const paused = isCheckInPausedByStatus(status);
  snapshot = {
    settings,
    lastMovedAt,
    promptOpen,
    msUntilPrompt:
      settings.enabled && !paused
        ? Math.max(0, settings.timeoutMinutes * 60_000 - (Date.now() - lastMovedAt))
        : null,
    pausedByStatus: paused,
    pauseStatus: paused ? status : null,
  };
}

function emit() {
  refreshSnapshot();
  for (const l of listeners) l();
}

export function subscribeCheckIn(listener: Listener): () => void {
  listeners.add(listener);
  void ensureLoaded();
  return () => listeners.delete(listener);
}

export function getCheckInSettings(): CheckInSettings {
  return settings;
}

export function getCheckInSnapshot(): CheckInSnapshot {
  return snapshot;
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CheckInSettings>;
      settings = {
        enabled: Boolean(parsed.enabled),
        timeoutMinutes: Math.min(120, Math.max(5, Number(parsed.timeoutMinutes) || 30)),
      };
    }
  } catch {
    settings = { ...DEFAULTS };
  } finally {
    loaded = true;
    emit();
  }
}

export async function setCheckInSettings(patch: Partial<CheckInSettings>): Promise<void> {
  await ensureLoaded();
  settings = {
    enabled: patch.enabled ?? settings.enabled,
    timeoutMinutes: Math.min(
      120,
      Math.max(5, patch.timeoutMinutes ?? settings.timeoutMinutes)
    ),
  };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  if (settings.enabled) {
    lastMovedAt = Date.now();
    promptOpen = false;
  }
  emit();
}

function noteMovement(at: number) {
  lastMovedAt = at;
  if (promptOpen) {
    promptOpen = false;
  }
  emit();
}

function considerPosition(pos: Position | null) {
  if (!pos) return;
  if (!lastPos) {
    lastPos = pos;
    noteMovement(pos.updatedAt);
    return;
  }
  const moved =
    distanceM(lastPos, pos) >= MOVE_THRESHOLD_M ||
    (pos.speed != null && pos.speed >= SPEED_THRESHOLD);
  lastPos = pos;
  if (moved) noteMovement(pos.updatedAt);
}

async function maybeNotifyLocal() {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Are you OK?',
        body: 'Trailmates noticed you have not moved. Open the app to check in — or set Resting / At camp if you stopped on purpose.',
        sound: true,
      },
      trigger: null,
    });
  } catch {
    /* ignore */
  }
}

function tick() {
  if (!settings.enabled) return;
  if (!isOnTrip()) {
    if (promptOpen) {
      promptOpen = false;
      emit();
    }
    return;
  }
  const state = getState();
  const self = state.memberships.find((m) => m.userId === state.selfId);
  if (self && !self.isSharing) return;

  if (isCheckInPausedByStatus(self?.status)) {
    if (promptOpen) {
      promptOpen = false;
    }
    emit();
    return;
  }

  if (state.sosEvents.some((e) => e.resolvedAt == null)) {
    if (promptOpen) {
      promptOpen = false;
      emit();
    }
    return;
  }

  if (promptOpen) {
    if (Date.now() - promptOpenedAt >= ESCALATE_AFTER_MS) {
      escalateCheckInToSos();
    }
    return;
  }

  const limit = settings.timeoutMinutes * 60_000;
  if (Date.now() - lastMovedAt < limit) {
    const prev = snapshot.msUntilPrompt;
    refreshSnapshot();
    if (snapshot.msUntilPrompt !== prev) {
      for (const l of listeners) l();
    }
    return;
  }

  promptOpen = true;
  promptOpenedAt = Date.now();
  emit();
  void maybeNotifyLocal();
}

/** Call from UI when the user confirms they are fine. */
export function dismissCheckInPrompt(): void {
  promptOpen = false;
  lastMovedAt = Date.now();
  emit();
}

/**
 * Stop check-in nagging by marking an intentional stop (also shared with the party).
 */
export function pauseCheckInAs(status: 'resting' | 'at_camp'): void {
  promptOpen = false;
  setMemberStatus(status);
  lastMovedAt = Date.now();
  emit();
}

/** Clear Resting / At camp and resume the stillness timer. */
export function resumeCheckInFromPause(): void {
  const status = selfStatus();
  if (isCheckInPausedByStatus(status)) {
    setMemberStatus(null);
  }
  lastMovedAt = Date.now();
  promptOpen = false;
  emit();
}

/** Call from UI when the user chooses to raise SOS from the check-in prompt. */
export function escalateCheckInToSos(): void {
  promptOpen = false;
  raiseSos('no_movement');
  emit();
}

export function startCheckInMonitor(): () => void {
  void ensureLoaded();
  let lastSeenStatus: MemberStatus | null | undefined = undefined;
  const unsubStore = subscribe(() => {
    if (!isOnTrip()) {
      if (promptOpen) {
        promptOpen = false;
        emit();
      }
      return;
    }
    const state = getState();
    considerPosition(state.positions[state.selfId] ?? null);
    const status = selfStatus();
    if (status !== lastSeenStatus) {
      lastSeenStatus = status;
      if (isCheckInPausedByStatus(status) && promptOpen) {
        promptOpen = false;
      }
      emit();
    }
  });
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = setInterval(tick, 15_000);

  const appSub = AppState.addEventListener('change', (next) => {
    if (next === 'active') tick();
  });

  return () => {
    unsubStore();
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    appSub.remove();
  };
}
