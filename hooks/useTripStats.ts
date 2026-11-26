import { useMemo } from 'react';

import { useParty, useStore } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import {
  buildTripSummary,
  formatDuration,
  formatElevation,
  formatTripDistance,
  type TripSummary,
} from '@/lib/tripSummary';

export function useTripStats(): TripSummary {
  const state = useStore();
  const { self } = useParty();
  const { buddies, self: selfPos } = usePartyPositions();

  return useMemo(
    () =>
      buildTripSummary({
        joinedAt: self?.joinedAt ?? state.now,
        now: state.now,
        selfTrail: state.trails[state.selfId] ?? [],
        self: selfPos,
        buddies,
      }),
    [
      self?.joinedAt,
      state.now,
      state.trails,
      state.selfId,
      selfPos,
      buddies,
    ]
  );
}

export { formatDuration, formatElevation, formatTripDistance };
