import { useMemo } from 'react';

import { useStore } from '@/hooks/useParty';
import { acknowledgeSos, raiseSos, resolveSos } from '@/lib/store';

export function useSOS() {
  const state = useStore();

  return useMemo(() => {
    const events = [...state.sosEvents].sort((a, b) => b.createdAt - a.createdAt);
    const active = events.find((e) => e.resolvedAt == null) ?? null;

    const acksFor = (sosEventId: string) =>
      state.acknowledgements
        .filter((a) => a.sosEventId === sosEventId)
        .map((a) => ({
          ...a,
          displayName:
            state.memberships.find((m) => m.userId === a.userId)?.displayName ?? 'Someone',
        }));

    return {
      events,
      active,
      acksFor,
      /** Everyone who could acknowledge, so "2 of 4" has a denominator. */
      otherMemberCount: state.memberships.filter(
        (m) => m.userId !== state.selfId && m.leftAt == null
      ).length,
      selfId: state.selfId,
      raise: raiseSos,
      resolve: resolveSos,
      acknowledge: acknowledgeSos,
      nameFor: (userId: string | null) =>
        state.memberships.find((m) => m.userId === userId)?.displayName ?? 'Someone',
    };
  }, [state]);
}
