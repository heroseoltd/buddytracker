import { useEffect, useSyncExternalStore } from 'react';

import {
  dismissCheckInPrompt,
  escalateCheckInToSos,
  getCheckInSnapshot,
  pauseCheckInAs,
  resumeCheckInFromPause,
  setCheckInSettings,
  subscribeCheckIn,
  type CheckInSettings,
} from '@/lib/checkIn';

export function useCheckIn() {
  const snap = useSyncExternalStore(subscribeCheckIn, getCheckInSnapshot, getCheckInSnapshot);

  return {
    settings: snap.settings,
    lastMovedAt: snap.lastMovedAt,
    promptOpen: snap.promptOpen,
    msUntilPrompt: snap.msUntilPrompt,
    pausedByStatus: snap.pausedByStatus,
    pauseStatus: snap.pauseStatus,
    setSettings: (patch: Partial<CheckInSettings>) => setCheckInSettings(patch),
    dismissPrompt: dismissCheckInPrompt,
    escalateToSos: escalateCheckInToSos,
    pauseAsResting: () => pauseCheckInAs('resting'),
    pauseAsAtCamp: () => pauseCheckInAs('at_camp'),
    resumeFromPause: resumeCheckInFromPause,
  };
}

/** Keep the monitor subscribed while the app is mounted (optional convenience). */
export function useCheckInMonitor() {
  useEffect(() => {
    let stop: (() => void) | undefined;
    void import('@/lib/checkIn').then(({ startCheckInMonitor }) => {
      stop = startCheckInMonitor();
    });
    return () => stop?.();
  }, []);
}
