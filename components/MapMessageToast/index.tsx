import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';

import { useChat } from '@/hooks/useChat';
import { getQuietChat, loadPreferences, subscribePreferences } from '@/lib/preferences';
import { colors, radius, space, type } from '@/lib/theme';
import type { Message } from '@/types/party';

const SHOW_MS = 4_500;

type Toast = {
  id: string;
  title: string;
  body: string;
  isSystem: boolean;
};

/**
 * Brief map overlay when a party chat (or SOS system) message lands.
 * Quiet hours mutes chat toasts; SOS / system messages still show.
 */
export function MapMessageToast() {
  const router = useRouter();
  const { messages, selfId, nameFor } = useChat();
  const [toast, setToast] = useState<Toast | null>(null);
  const [quiet, setQuiet] = useState(getQuietChat);
  const seenIds = useRef<Set<string> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadPreferences().then(() => setQuiet(getQuietChat()));
    return subscribePreferences(() => setQuiet(getQuietChat()));
  }, []);

  useEffect(() => {
    // First paint: mark existing messages as seen so fixture/history don't toast.
    if (seenIds.current == null) {
      seenIds.current = new Set(messages.map((m) => m.id));
      return;
    }

    const fresh = messages.filter((m) => !seenIds.current!.has(m.id));
    for (const m of messages) seenIds.current.add(m.id);
    if (fresh.length === 0) return;

    const latest = fresh.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    if (quiet && latest.type !== 'system') return;
    show(latest);
  }, [messages, quiet]);

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const show = (m: Message) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);

    const isSystem = m.type === 'system';
    const mine = m.userId === selfId;
    setToast({
      id: m.id,
      title: isSystem ? 'Alert' : mine ? 'You' : nameFor(m.userId),
      body: m.text,
      isSystem,
    });
    hideTimer.current = setTimeout(() => setToast(null), SHOW_MS);
  };

  if (!toast) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Message from ${toast.title}: ${toast.body}. Open chat.`}
      onPress={() => {
        setToast(null);
        router.push('/(tabs)/chat');
      }}
      style={[styles.toast, toast.isSystem && styles.toastSos]}
    >
      <Text style={[styles.title, toast.isSystem && styles.titleSos]} numberOfLines={1}>
        {toast.title}
      </Text>
      <Text style={styles.body} numberOfLines={2}>
        {toast.body}
      </Text>
      <Text style={styles.hint}>Tap to open chat</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toast: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(20,26,33,0.96)',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: 2,
  },
  toastSos: {
    borderColor: colors.danger,
    backgroundColor: 'rgba(42,18,24,0.96)',
  },
  title: { color: colors.accent, ...type.caption, textTransform: 'uppercase' },
  titleSos: { color: colors.danger },
  body: { color: colors.text, ...type.body, lineHeight: 20 },
  hint: { color: colors.textFaint, ...type.caption, marginTop: 2 },
});
