import { useMemo } from 'react';

import { useStore } from '@/hooks/useParty';
import { PRESET_MESSAGES } from '@/lib/mockData';
import { markMessagesRead, sendMessage } from '@/lib/store';
import type { MessageRead } from '@/types/party';

export function useChat() {
  const state = useStore();

  return useMemo(
    () => ({
      messages: [...state.messages].sort((a, b) => a.createdAt - b.createdAt),
      presets: PRESET_MESSAGES,
      send: sendMessage,
      markRead: markMessagesRead,
      selfId: state.selfId,
      unreadCount: state.messages.filter(
        (m) =>
          m.userId !== state.selfId &&
          !state.messageReads.some((r) => r.messageId === m.id && r.userId === state.selfId)
      ).length,
      nameFor: (userId: string | null) =>
        state.memberships.find((m) => m.userId === userId)?.displayName ?? 'Someone',
      readersFor: (messageId: string): MessageRead[] =>
        state.messageReads
          .filter((r) => r.messageId === messageId && r.userId !== state.selfId)
          .sort((a, b) => a.readAt - b.readAt),
    }),
    [state]
  );
}
