import { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

/**
 * Persistent flashing SOS strip on the map while an alarm is unresolved.
 * Not a claim on emergency services — party awareness only.
 */
export function MapSosBanner({
  name,
  isSelf,
  delivery,
  canAcknowledge,
  onNavigate,
  onCompass,
  onAcknowledge,
  onOpenAlerts,
}: {
  name: string;
  isSelf: boolean;
  /** Your own alarm only: not yet confirmed by the server, or refused by it. */
  delivery?: 'pending' | 'failed';
  canAcknowledge: boolean;
  onNavigate: () => void;
  onCompass: () => void;
  onAcknowledge?: () => void;
  onOpenAlerts?: () => void;
}) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.4,
          duration: 450,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          useNativeDriver: true,
        }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);

  const title = !isSelf
    ? `${name} — SOS`
    : delivery === 'pending'
      ? 'SOS not sent yet'
      : delivery === 'failed'
        ? 'SOS could not be sent'
        : 'Your SOS is live';
  const sub = !isSelf
    ? 'Not emergency services — navigate to your buddy.'
    : delivery === 'pending'
      ? 'No connection — party not alerted yet. Still trying. Tap for alerts.'
      : delivery === 'failed'
        ? 'Party not alerted. Tap for alerts.'
        : 'Your party has been alerted. Tap for alerts.';

  return (
    <Animated.View style={[styles.wrap, { opacity: pulse }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. Open alerts.`}
        onPress={onOpenAlerts}
        style={styles.header}
      >
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.sub}>{sub}</Text>
      </Pressable>

      {!isSelf ? (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Navigate to ${name} on the map`}
            onPress={onNavigate}
            style={({ pressed }) => [styles.btn, styles.btnPrimary, pressed && styles.pressed]}
          >
            <Text style={styles.btnPrimaryText}>Navigate to buddy</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open compass toward ${name}`}
            onPress={onCompass}
            style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
          >
            <Text style={styles.btnText}>Compass</Text>
          </Pressable>
          {canAcknowledge && onAcknowledge ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Acknowledge SOS"
              onPress={onAcknowledge}
              style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
            >
              <Text style={styles.btnText}>Ack</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
    maxWidth: 400,
    backgroundColor: 'rgba(90, 12, 18, 0.96)',
    borderWidth: 2,
    borderColor: colors.danger,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  header: { gap: 2 },
  title: {
    color: colors.danger,
    ...type.heading,
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  sub: {
    color: colors.text,
    ...type.caption,
    textAlign: 'center',
    opacity: 0.9,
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
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  btnText: { color: colors.text, ...type.label },
  btnPrimaryText: { color: '#fff', ...type.label },
  pressed: { opacity: 0.75 },
});
