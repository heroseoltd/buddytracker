import { useSyncExternalStore } from 'react';

import { getState, setOnline, setSharing, subscribe, isOnTrip } from '@/lib/store';

/** Every other hook builds on this. Returns the whole store snapshot. */
export function useStore() {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function useParty() {
  const state = useStore();
  const self = state.memberships.find((m) => m.userId === state.selfId) ?? null;

  return {
    party: state.party,
    memberships: state.memberships,
    self,
    isSharing: self?.isSharing ?? false,
    setSharing,
    isOnline: state.isOnline,
    setOnline,
    queuedWrites: state.queuedWrites,
    onTrip: isOnTrip(),
  };
}
