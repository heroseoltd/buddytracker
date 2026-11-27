import { Image, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors, radius, space, type } from '@/lib/theme';

export type PhotoLightboxAction = {
  label: string;
  onPress: () => void;
  destructive?: boolean;
};

type Props = {
  visible: boolean;
  uri: string | null;
  title?: string | null;
  caption?: string | null;
  actions?: PhotoLightboxAction[];
  onClose: () => void;
};

/**
 * Full-screen photo viewer for map pin images.
 */
export function PhotoLightbox({
  visible,
  uri,
  title,
  caption,
  actions = [],
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  if (!uri) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={[styles.root, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.md }]}>
        <View style={styles.topBar}>
          <View style={styles.topText}>
            {title ? <Text style={styles.title}>{title}</Text> : null}
            {caption ? <Text style={styles.caption}>{caption}</Text> : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close photo"
            onPress={onClose}
            hitSlop={12}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={28} color="#FFFFFF" />
          </Pressable>
        </View>

        <Pressable style={styles.imageWrap} onPress={onClose}>
          <Image
            source={{ uri }}
            style={{ width: width - space.lg * 2, height: Math.min(height * 0.62, width) }}
            resizeMode="contain"
            accessibilityLabel={title ? `${title} photo` : 'Marker photo'}
          />
        </Pressable>

        {actions.length > 0 ? (
          <View style={styles.actions}>
            {actions.map((a) => (
              <Pressable
                key={a.label}
                accessibilityRole="button"
                onPress={() => {
                  a.onPress();
                  onClose();
                }}
                style={({ pressed }) => [
                  styles.actionBtn,
                  a.destructive && styles.actionDanger,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.actionText, a.destructive && styles.actionDangerText]}>
                  {a.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(11,15,20,0.96)',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  topText: { flex: 1, gap: 4 },
  title: { color: '#FFFFFF', ...type.heading },
  caption: { color: 'rgba(255,255,255,0.8)', ...type.body },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { gap: space.sm },
  actionBtn: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.line,
  },
  actionDanger: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
  actionText: { color: '#FFFFFF', ...type.label },
  actionDangerText: { color: colors.danger },
  pressed: { opacity: 0.75 },
});
