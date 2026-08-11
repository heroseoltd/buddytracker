import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PARTY } from '@/lib/mockData';
import { colors, radius, space, type } from '@/lib/theme';

export default function JoinScreen() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const normalised = code.trim().toUpperCase();

    // Mirrors join_party()'s statuses. The real call is a single RPC that
    // returns 'joined' | 'invalid_or_expired_code' | 'rate_limited'.
    if (normalised.length < 8) {
      setError('Codes are 8 characters.');
      return;
    }
    if (normalised !== PARTY.inviteCode) {
      setError('That code is not valid, or the trip has expired.');
      return;
    }
    router.replace('/(tabs)/map');
  };

  return (
    <View style={styles.root}>
      <Text style={styles.label}>Trip code</Text>
      <TextInput
        value={code}
        onChangeText={(t) => {
          setCode(t);
          setError(null);
        }}
        placeholder={PARTY.inviteCode}
        placeholderTextColor={colors.textFaint}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={8}
        style={styles.input}
        accessibilityLabel="Trip code"
        onSubmitEditing={submit}
      />

      <Text style={styles.hint}>
        Eight characters, no I, L, O or U — so nothing is ambiguous when it's read aloud in the
        wind. For this demo, use {PARTY.inviteCode}.
      </Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        onPress={submit}
        accessibilityRole="button"
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      >
        <Text style={styles.primaryText}>Join trip</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground, padding: space.xl, gap: space.md },
  label: { color: colors.textSoft, ...type.label },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    color: colors.text,
    fontSize: 24,
    letterSpacing: 6,
    textAlign: 'center',
  },
  hint: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  error: { color: colors.danger, ...type.label },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    marginTop: space.sm,
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.75 },
});
