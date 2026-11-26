import { useEffect, useState } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatThread } from '@/components/ChatThread';
import { PresetMessageBar } from '@/components/PresetMessageBar';
import { useChat } from '@/hooks/useChat';
import { useParty } from '@/hooks/useParty';
import type { BleChatStatus } from '@/lib/bleChat';
import { subscribeBleChatStatus } from '@/lib/bleChat';
import { setChatFocused } from '@/lib/chatFocus';
import { colors, radius, space, type } from '@/lib/theme';

const TAB_BAR_STYLE = {
  backgroundColor: colors.surface,
  borderTopColor: colors.line,
} as const;

export default function ChatScreen() {
  const navigation = useNavigation();
  const router = useRouter();
  const { onTrip } = useParty();
  const { messages, presets, send, markRead, selfId, nameFor, readersFor } = useChat();
  const [draft, setDraft] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [ble, setBle] = useState<BleChatStatus>({
    supported: false,
    active: false,
    nearby: 0,
    lastError: null,
  });
  const insets = useSafeAreaInsets();

  // Opening Chat (or receiving new messages while here) marks them read for the party.
  useEffect(() => {
    markRead();
  }, [messages, markRead]);

  useEffect(() => {
    const onFocus = navigation.addListener('focus', () => {
      setChatFocused(true);
      markRead();
    });
    const onBlur = navigation.addListener('blur', () => setChatFocused(false));
    return () => {
      onFocus();
      onBlur();
    };
  }, [navigation, markRead]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const onHide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  useEffect(() => {
    const parent = navigation.getParent();
    if (!parent) return;
    if (keyboardHeight > 0) {
      parent.setOptions({ tabBarStyle: { display: 'none' } });
    } else {
      parent.setOptions({ tabBarStyle: TAB_BAR_STYLE });
    }
    return () => {
      parent.setOptions({ tabBarStyle: TAB_BAR_STYLE });
    };
  }, [keyboardHeight, navigation]);

  // Nearby BLE is started with the trip (not this tab). Status only.
  useEffect(() => {
    return subscribeBleChatStatus(setBle);
  }, []);

  const submit = () => {
    if (!draft.trim()) return;
    send(draft, 'free_text');
    setDraft('');
  };

  const bottomPad = keyboardHeight > 0 ? keyboardHeight : insets.bottom;
  const bleLabel = !ble.supported
    ? null
    : ble.active
      ? ble.nearby > 0
        ? `Nearby · BLE · ${ble.nearby}`
        : 'Nearby · BLE on'
      : ble.lastError
        ? `BLE · ${ble.lastError}`
        : null;

  if (!onTrip) {
    return (
      <View style={[styles.root, styles.emptyWrap]}>
        <Text style={styles.emptyTitle}>Not on a trip</Text>
        <Text style={styles.emptyBody}>
          Party chat starts when you start or join a trip. The map still works without one.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/onboarding')}
          style={({ pressed }) => [styles.send, pressed && styles.pressed]}
        >
          <Text style={styles.sendText}>Start or join</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingBottom: bottomPad }]}>
      {bleLabel ? (
        <View style={styles.bleBar}>
          <Text style={styles.bleText} numberOfLines={1}>
            {bleLabel}
          </Text>
        </View>
      ) : null}

      <ChatThread
        messages={messages}
        selfId={selfId}
        nameFor={nameFor}
        readersFor={readersFor}
      />

      <View style={styles.footer}>
        <PresetMessageBar presets={presets} onSend={(t) => send(t, 'preset')} />

        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={submit}
            placeholder={ble.active ? 'Message · BLE nearby' : 'Message'}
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  bleBar: {
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
    backgroundColor: colors.accentSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  bleText: { color: colors.text, ...type.caption, textAlign: 'center' },
  footer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.ground },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    color: colors.text,
    ...type.body,
    includeFontPadding: false,
  },
  send: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  sendDisabled: { opacity: 0.4 },
  sendText: { color: colors.ground, ...type.label },
  pressed: { opacity: 0.75 },
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
    gap: space.md,
  },
  emptyTitle: { color: colors.text, ...type.heading },
  emptyBody: { color: colors.textFaint, ...type.body, textAlign: 'center' },
});
