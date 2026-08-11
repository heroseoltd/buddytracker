import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ChatThread } from '@/components/ChatThread';
import { PresetMessageBar } from '@/components/PresetMessageBar';
import { useChat } from '@/hooks/useChat';
import { colors, radius, space, type } from '@/lib/theme';

export default function ChatScreen() {
  const { messages, presets, send, selfId, nameFor } = useChat();
  const [draft, setDraft] = useState('');

  const submit = () => {
    if (!draft.trim()) return;
    send(draft, 'free_text');
    setDraft('');
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      <ChatThread messages={messages} selfId={selfId} nameFor={nameFor} />

      <View style={styles.footer}>
        <PresetMessageBar presets={presets} onSend={(t) => send(t, 'preset')} />

        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={submit}
            placeholder="Message the party"
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            returnKeyType="send"
            accessibilityLabel="Message the party"
          />
          <Pressable
            onPress={submit}
            disabled={!draft.trim()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.send,
              !draft.trim() && styles.sendDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.sendText}>Send</Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  footer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.ground },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.lg,
    paddingTop: space.sm,
  },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    color: colors.text,
    ...type.body,
  },
  send: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  sendDisabled: { opacity: 0.35 },
  pressed: { opacity: 0.7 },
  sendText: { color: '#fff', ...type.label },
});
