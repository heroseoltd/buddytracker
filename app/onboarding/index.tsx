import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, type } from '@/lib/theme';

export default function OnboardingScreen() {
  const router = useRouter();

  return (
    <View style={styles.root}>
      <View style={styles.hero}>
        <Text style={styles.title}>Buddy Tracker</Text>
        <Text style={styles.strap}>
          Know where everyone is, how far up, and whether they're alright.
        </Text>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/(tabs)/map')}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Start a trip</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/onboarding/join')}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>Join with a code</Text>
        </Pressable>
      </View>

      <Text style={styles.disclaimer}>
        Buddy Tracker keeps a group aware of each other outdoors. It is not a substitute for a
        personal locator beacon or a satellite messenger, and it never contacts the emergency
        services for you.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground, padding: space.xl, justifyContent: 'space-between' },
  hero: { flex: 1, justifyContent: 'center', gap: space.md },
  title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1.2 },
  strap: { color: colors.textSoft, fontSize: 18, lineHeight: 26, maxWidth: 320 },
  actions: { gap: space.md },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  secondary: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
  },
  secondaryText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  disclaimer: {
    color: colors.textFaint,
    ...type.caption,
    lineHeight: 16,
    marginTop: space.xl,
  },
});
