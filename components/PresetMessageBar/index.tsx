import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

/**
 * One-tap replies. Typing with cold hands in gloves is the thing this avoids,
 * so the targets are deliberately large and the list is short enough to scan.
 */
export function PresetMessageBar({
  presets,
  onSend,
}: {
  presets: readonly string[];
  onSend: (text: string) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {presets.map((preset) => (
        <Pressable
          key={preset}
          onPress={() => onSend(preset)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <Text style={styles.text} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {preset}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
  chip: {
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pressed: { opacity: 0.7 },
  text: {
    color: colors.text,
    ...type.label,
    includeFontPadding: false,
  },
});
