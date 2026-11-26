import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

const HOLD_MS = 2000;

type Variant = 'default' | 'fab';

/**
 * Press and hold, not tap.
 *
 * An SOS that fires on a single tap will fire in someone's pocket. The hold is
 * the confirmation step, and the ring filling is what tells the user how much
 * longer to keep their thumb down — a hold with no feedback just feels broken.
 */
export function SOSButton({
  onTrigger,
  disabled,
  variant = 'default',
}: {
  onTrigger: () => void;
  disabled?: boolean;
  variant?: Variant;
}) {
  const [holding, setHolding] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const start = () => {
    if (disabled) return;
    setHolding(true);
    Animated.timing(progress, {
      toValue: 1,
      duration: HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
    timer.current = setTimeout(() => {
      setHolding(false);
      progress.setValue(0);
      onTrigger();
    }, HOLD_MS);
  };

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    Animated.timing(progress, {
      toValue: 0,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    }).start();
  };

  const height = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  if (variant === 'fab') {
    return (
      <Pressable
        onPressIn={start}
        onPressOut={cancel}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Hold to raise an SOS"
        accessibilityHint="Hold for two seconds. Alerts your party only — does not contact emergency services."
        style={({ pressed }) => [
          styles.fab,
          holding && styles.fabHolding,
          pressed && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        <Animated.View style={[styles.fabFill, { height }]} />
        <Text style={styles.fabLabel}>SOS</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        onPressIn={start}
        onPressOut={cancel}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Hold to raise an SOS"
        style={({ pressed }) => [
          styles.button,
          pressed && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        <Animated.View style={[styles.fill, { width }]} />
        <Text style={styles.label}>SOS</Text>
        <Text style={styles.sub}>{holding ? 'Keep holding…' : 'Hold for 2 seconds'}</Text>
      </Pressable>

      <Text style={styles.disclaimer}>
        Alerts your party only. This does not contact emergency services.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  button: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 2,
    borderColor: colors.danger,
    borderRadius: radius.lg,
    paddingVertical: space.xl,
    alignItems: 'center',
    overflow: 'hidden',
  },
  pressed: { opacity: 0.9 },
  disabled: { opacity: 0.4 },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: colors.danger,
    opacity: 0.35,
  },
  label: { color: colors.danger, fontSize: 34, fontWeight: '800', letterSpacing: 3 },
  sub: { color: colors.textSoft, ...type.label, marginTop: space.xs },
  disclaimer: { color: colors.textFaint, ...type.caption, textAlign: 'center', lineHeight: 15 },
  fab: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    borderWidth: 2,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fabHolding: { borderColor: colors.danger },
  fabFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.danger,
    opacity: 0.45,
  },
  fabLabel: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});
