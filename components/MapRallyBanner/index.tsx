import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

/**
 * Persistent strip while a party rally (meet-here with deadline) is live.
 * Navigate keeps the map on the pin; Open Maps is phone turn-by-turn.
 */
export function MapRallyBanner({
  title,
  detail,
  onNavigate,
  onOpenMaps,
  onDismiss,
}: {
  title: string;
  detail: string;
  onNavigate: () => void;
  onOpenMaps: () => void;
  onDismiss?: () => void;
}) {
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${detail}`}
        onPress={onDismiss ?? onNavigate}
        style={styles.header}
      >
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.sub}>{detail}</Text>
      </Pressable>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Navigate to rally on the map"
          onPress={onNavigate}
          style={({ pressed }) => [styles.btn, styles.btnPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.btnPrimaryText}>Navigate to rally</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open phone maps for directions to the rally"
          onPress={onOpenMaps}
          style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
        >
          <Text style={styles.btnText}>Open Maps</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
    maxWidth: 400,
    backgroundColor: 'rgba(42, 33, 16, 0.96)',
    borderWidth: 2,
    borderColor: colors.warn,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  header: { gap: 2 },
  title: {
    color: colors.warn,
    ...type.heading,
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    includeFontPadding: false,
  },
  sub: {
    color: colors.text,
    ...type.caption,
    textAlign: 'center',
    opacity: 0.9,
    includeFontPadding: false,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    justifyContent: 'center',
  },
  btn: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 32,
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  btnPrimary: {
    backgroundColor: colors.warn,
    borderColor: colors.warn,
  },
  btnText: { color: colors.text, ...type.label, includeFontPadding: false },
  btnPrimaryText: { color: colors.ground, ...type.label, includeFontPadding: false },
  pressed: { opacity: 0.75 },
});
