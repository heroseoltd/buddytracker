import { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

type Props = {
  visible: boolean;
  title: string;
  message?: string;
  initialName: string;
  confirmLabel?: string;
  placeholder?: string;
  onCancel: () => void;
  onConfirm: (name: string) => void;
};

/** Cross-platform name prompt (Alert.prompt is iOS-only). */
export function NameTripModal({
  visible,
  title,
  message,
  initialName,
  confirmLabel = 'Save',
  placeholder = 'Route name',
  onCancel,
  onConfirm,
}: Props) {
  const [name, setName] = useState(initialName);

  useEffect(() => {
    if (visible) setName(initialName);
  }, [visible, initialName]);

  const trimmed = name.trim();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <Text style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={placeholder}
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              if (trimmed) onConfirm(trimmed);
            }}
            style={styles.input}
          />
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              onPress={onCancel}
              style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!trimmed}
              onPress={() => onConfirm(trimmed)}
              style={({ pressed }) => [
                styles.btn,
                styles.confirm,
                !trimmed && styles.disabled,
                pressed && trimmed && styles.pressed,
              ]}
            >
              <Text style={styles.confirmText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18,39,42,0.45)',
    justifyContent: 'center',
    padding: space.xl,
  },
  card: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
  },
  title: { color: colors.text, ...type.title },
  message: { color: colors.textSoft, ...type.body, lineHeight: 22 },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    color: colors.text,
    ...type.body,
  },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
  btn: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
  },
  confirm: { backgroundColor: colors.accent },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.8 },
  cancelText: { color: colors.textSoft, ...type.label },
  confirmText: { color: colors.onAccent, ...type.label, fontWeight: '700' },
});
