import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { clockTime } from '@/lib/format';
import { memberIndex } from '@/lib/mockData';
import { colors, pinColor, radius, space, type } from '@/lib/theme';
import type { Message, MessageRead } from '@/types/party';

export function ChatThread({
  messages,
  selfId,
  nameFor,
  readersFor,
}: {
  messages: Message[];
  selfId: string;
  nameFor: (userId: string | null) => string;
  readersFor: (messageId: string) => MessageRead[];
}) {
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [messages.length]);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
    >
      {messages.map((m) => {
        // System messages are written by the database trigger on an SOS insert,
        // never by a client — so they are styled as an event, not as speech.
        if (m.type === 'system') {
          return (
            <View key={m.id} style={styles.systemRow}>
              <Text style={styles.systemText}>{m.text}</Text>
              <Text style={styles.systemTime}>{clockTime(m.createdAt)}</Text>
            </View>
          );
        }

        const mine = m.userId === selfId;
        const readers = mine ? readersFor(m.id) : [];
        return (
          <View key={m.id} style={[styles.row, mine && styles.rowMine]}>
            {!mine ? (
              <Text style={[styles.author, { color: pinColor(memberIndex(m.userId ?? '')) }]}>
                {nameFor(m.userId)}
              </Text>
            ) : null}
            <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
              <Text style={styles.text}>{m.text}</Text>
              {m.via === 'ble' ? <Text style={styles.via}>via Bluetooth</Text> : null}
            </View>
            <View style={[styles.metaRow, mine && styles.metaRowMine]}>
              <Text style={styles.time}>{clockTime(m.createdAt)}</Text>
              {readers.length > 0 ? (
                <View
                  style={styles.readDots}
                  accessibilityLabel={`Read by ${readers.map((r) => nameFor(r.userId)).join(', ')}`}
                >
                  {readers.map((r) => (
                    <View
                      key={`${m.id}-${r.userId}`}
                      style={[
                        styles.readDot,
                        { backgroundColor: pinColor(memberIndex(r.userId)) },
                      ]}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: space.lg, gap: space.lg },
  row: { alignItems: 'flex-start', gap: space.xs, maxWidth: '84%' },
  rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  author: { ...type.caption, textTransform: 'uppercase', includeFontPadding: false },
  bubble: { borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md },
  bubbleTheirs: { backgroundColor: colors.surfaceRaised, borderTopLeftRadius: radius.sm },
  bubbleMine: { backgroundColor: colors.accentSoft, borderTopRightRadius: radius.sm },
  text: { color: colors.text, ...type.body, lineHeight: 21 },
  via: { color: colors.textFaint, ...type.caption, marginTop: 4 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  metaRowMine: { flexDirection: 'row-reverse' },
  time: { color: colors.textFaint, ...type.caption, includeFontPadding: false },
  readDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  readDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.ground,
  },
  systemRow: {
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: 2,
  },
  systemText: { color: colors.danger, ...type.label },
  systemTime: { color: colors.textFaint, ...type.caption },
});
