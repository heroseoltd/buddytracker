import { useMemo } from 'react';

import { useStore } from '@/hooks/useParty';
import { PRESET_MESSAGES } from '@/lib/mockData';
import { sendMessage } from '@/lib/store';

export function useChat() {
  const state = useStore();

  return useMemo(
    () => ({
      messages: [...state.messages].sort((a, b) => a.createdAt - b.createdAt),
      presets: PRESET_MESSAGES,
      send: sendMessage,
      selfId: state.selfId,
      nameFor: (userId: string | null) =>
        state.memberships.find((m) => m.userId === userId)?.displayName ?? 'Someone',
    }),
    [state]
  );
}
