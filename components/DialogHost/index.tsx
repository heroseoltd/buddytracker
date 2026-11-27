import { useSyncExternalStore } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  dismissDialog,
  getCurrentDialog,
  resolveDialog,
  subscribeDialogs,
  type DialogButton,
  type DialogRequest,
} from '@/lib/dialog';
import { colors, radius, space, type } from '@/lib/theme';

/**
 * Draws whatever `showDialog` queued. Mounted once, above the navigator.
 * Up to two buttons: a centred card. Three or more: a bottom sheet listing
 * every option, with Cancel pinned at the bottom.
 */
export function DialogHost() {
  const dialog = useSyncExternalStore(subscribeDialogs, getCurrentDialog, getCurrentDialog);
  if (!dialog) return null;
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => dismissDialog(dialog.id)}
    >
      {dialog.buttons.length > 2 ? <Sheet dialog={dialog} /> : <Card dialog={dialog} />}
    </Modal>
  );
}

function Card({ dialog }: { dialog: DialogRequest }) {
  return (
    <Pressable
      accessibilityLabel="Dismiss"
      style={styles.cardBackdrop}
      onPress={() => dismissDialog(dialog.id)}
    >
      <Pressable
        accessibilityRole="alert"
        style={styles.card}
        onPress={(e) => e.stopPropagation()}
      >
        <Text style={styles.title}>{dialog.title}</Text>
        {dialog.message ? <Text style={styles.message}>{dialog.message}</Text> : null}
        <View style={styles.cardRow}>
          {orderForCard(dialog.buttons).map((b, i) => (
            <Pressable
              key={`${i}-${b.text ?? ''}`}
              accessibilityRole="button"
              onPress={() => resolveDialog(dialog.id, b)}
              style={({ pressed }) => [
                styles.cardBtn,
                b.style !== 'cancel' && styles.cardBtnPrimary,
                b.style === 'destructive' && styles.cardBtnDanger,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.cardBtnText,
                  b.style === 'cancel' && styles.cardBtnTextCancel,
                ]}
              >
                {b.text ?? 'OK'}
              </Text>
            </Pressable>
          ))}
        </View>
      </Pressable>
    </Pressable>
  );
}

/** Cancel sits on the left, the action on the right. */
function orderForCard(buttons: DialogButton[]): DialogButton[] {
  const cancel = buttons.filter((b) => b.style === 'cancel');
  const rest = buttons.filter((b) => b.style !== 'cancel');
  return [...cancel, ...rest];
}

function Sheet({ dialog }: { dialog: DialogRequest }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const cancel = dialog.buttons.find((b) => b.style === 'cancel') ?? null;
  const options = dialog.buttons.filter((b) => b !== cancel);

  return (
    <Pressable
      accessibilityLabel="Dismiss"
      style={styles.sheetBackdrop}
      onPress={() => dismissDialog(dialog.id)}
    >
      <Pressable
        accessibilityRole="menu"
        style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, space.md) }]}
        onPress={(e) => e.stopPropagation()}
      >
        <View style={styles.grabber} />
        <Text style={styles.title}>{dialog.title}</Text>
        {dialog.message ? <Text style={styles.message}>{dialog.message}</Text> : null}
        <ScrollView
          style={{ maxHeight: height * 0.55 }}
          contentContainerStyle={styles.sheetList}
          keyboardShouldPersistTaps="handled"
        >
          {options.map((b, i) => (
            <Pressable
              key={`${i}-${b.text ?? ''}`}
              accessibilityRole="menuitem"
              onPress={() => resolveDialog(dialog.id, b)}
              style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
            >
              <Text
                style={[
                  styles.optionText,
                  b.style === 'destructive' && styles.optionTextDanger,
                ]}
              >
                {b.text ?? 'OK'}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          onPress={() => resolveDialog(dialog.id, cancel)}
          style={({ pressed }) => [styles.sheetCancel, pressed && styles.pressed]}
        >
          <Text style={styles.sheetCancelText}>{cancel?.text ?? 'Close'}</Text>
        </Pressable>
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(18,39,42,0.45)',
    justifyContent: 'center',
    padding: space.xl,
  },
  card: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.md,
  },
  title: { color: colors.text, ...type.title },
  message: { color: colors.textSoft, ...type.body },
  cardRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space.sm,
    marginTop: space.xs,
  },
  cardBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  cardBtnPrimary: { backgroundColor: colors.accent },
  cardBtnDanger: { backgroundColor: colors.danger },
  cardBtnText: { color: '#fff', ...type.label, fontWeight: '700' },
  cardBtnTextCancel: { color: colors.textSoft, fontWeight: '500' },
  pressed: { opacity: 0.75 },

  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(18,39,42,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radius.lg + 6,
    borderTopRightRadius: radius.lg + 6,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.line,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.sm,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: space.xs,
  },
  sheetList: { gap: space.xs, paddingVertical: space.xs },
  option: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  optionPressed: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  optionText: { color: colors.text, ...type.heading, fontWeight: '500' },
  optionTextDanger: { color: colors.danger },
  sheetCancel: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    marginTop: space.xs,
  },
  sheetCancelText: { color: colors.textSoft, ...type.heading },
});
