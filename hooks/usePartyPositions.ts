import { useMemo, useSyncExternalStore } from 'react';

import { useStore } from '@/hooks/useParty';
import { altitudeDelta } from '@/lib/altitude';
import { bearingDeg, distanceM } from '@/lib/bearing';
import { getStaleAfterMs, subscribePreferences } from '@/lib/preferences';
import { buildTrailLines } from '@/lib/trails';
import type { Buddy, Position } from '@/types/party';

/**
 * Everyone in the party except you, joined to their latest position and sorted
 * by distance — nearest first, which is the order that matters when you are
 * looking for someone.
 *
 * A member who has paused sharing is dropped entirely. In production that is
 * enforced by the current_positions select policy, not by the client; doing it
 * here as well keeps the demo honest about what the party can actually see.
 */
export function usePartyPositions() {
  const state = useStore();
  const staleAfterMs = useSyncExternalStore(
    subscribePreferences,
    getStaleAfterMs,
    getStaleAfterMs
  );

  return useMemo(() => {
    const self: Position | null = state.positions[state.selfId] ?? null;
    const selfMembership = state.memberships.find((m) => m.userId === state.selfId) ?? null;

    const buddies: Buddy[] = state.memberships
      .filter((m) => m.userId !== state.selfId && m.leftAt == null && m.isSharing)
      .map((membership) => {
        const position = state.positions[membership.userId] ?? null;
        const altitude = altitudeDelta(self, position);
        const ageMs = position ? state.now - position.updatedAt : null;

        return {
          membership,
          position,
          distanceM: self && position ? distanceM(self, position) : null,
          bearingDeg: self && position ? bearingDeg(self, position) : null,
          altitudeDeltaM: altitude.deltaM,
          altitudeConfidence: altitude.confidence,
          ageMs,
          isStale: ageMs != null && ageMs > staleAfterMs,
        };
      })
      .sort((a, b) => {
        if (a.distanceM == null) return 1;
        if (b.distanceM == null) return -1;
        return a.distanceM - b.distanceM;
      });

    const selfAgeMs = self ? state.now - self.updatedAt : null;

    const trailUserIds = [
      state.selfId,
      ...buddies.map((b) => b.membership.userId),
    ];

    return {
      self,
      selfMembership,
      selfIsStale: selfAgeMs != null && selfAgeMs > staleAfterMs,
      buddies,
      /** Within 500m — the "who is actually with me" count for the map banner. */
      nearbyCount: buddies.filter((b) => b.distanceM != null && b.distanceM <= 500).length,
      markers: state.markers,
      communityMarkers: state.communityMarkers,
      trails: buildTrailLines(state.trails, trailUserIds, state.selfId),
      now: state.now,
    };
  }, [state, staleAfterMs]);
}

export function useBuddy(userId: string) {
  const { buddies, self } = usePartyPositions();
  return {
    buddy: buddies.find((b) => b.membership.userId === userId) ?? null,
    self,
  };
}
