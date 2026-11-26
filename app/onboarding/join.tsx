import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { extractInviteCode } from '@/lib/invite';
import { PARTY } from '@/lib/mockData';
import { getMyNameSync, loadMyName, setMyName } from '@/lib/myName';
import { enterLiveParty, getState, isLiveParty, leaveParty } from '@/lib/store';
import { ensureAnonSession, hasSupabaseConfig, joinPartyRemote } from '@/lib/supabase';
import { colors, radius, space, type } from '@/lib/theme';

export default function JoinScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string | string[] }>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(() => getMyNameSync() ?? '');

  useEffect(() => {
    void loadMyName().then((saved) => {
      if (saved) setName((current) => current || saved);
    });
  }, []);

  // Prefill from deep link / query: buddytracker://onboarding/join?code=…
  useEffect(() => {
    const raw = Array.isArray(params.code) ? params.code[0] : params.code;
    if (!raw) return;
    const extracted = extractInviteCode(String(raw));
    if (extracted) setCode(extracted);
  }, [params.code]);

  const submit = async () => {
    const normalised = extractInviteCode(code) ?? code.trim().toUpperCase();
    setError(null);

    if (normalised.length < 8) {
      setError('Codes are 8 characters.');
      return;
    }
    const displayName = name.trim().slice(0, 40);
    if (!displayName) {
      setError('Add your name so the others know who you are on the map.');
      return;
    }
    void setMyName(displayName);

    if (!hasSupabaseConfig()) {
      if (normalised !== PARTY.inviteCode) {
        setError('That code is not valid, or the trip has expired.');
        return;
      }
      const { enterFixtureDemo } = await import('@/lib/store');
      enterFixtureDemo();
      router.replace('/(tabs)/map');
      return;
    }

    setBusy(true);
    try {
      // Check the code before leaving the trip you are on: a mistyped code
      // must not drop you out of it.
      const wasLive = isLiveParty();
      const oldPartyId = wasLive ? getState().party.id : null;
      if (!wasLive) await leaveParty();
      const userId = await ensureAnonSession();
      const result = await joinPartyRemote(normalised, displayName);
      if (result.status === 'joined' && result.partyId) {
        if (wasLive && oldPartyId === result.partyId) {
          router.replace('/(tabs)/map');
          return;
        }
        if (wasLive) await leaveParty();
        enterLiveParty({
          partyId: result.partyId,
          inviteCode: normalised,
          partyName: 'Trip',
          userId,
          displayName,
          role: 'member',
        });
        router.replace('/(tabs)/map');
        return;
      }
      if (result.status === 'rate_limited') {
        setError('Too many attempts. Wait a minute and try again.');
        return;
      }
      if (result.status === 'not_authenticated') {
        setError('Could not sign in this device. Try again.');
        return;
      }
      setError('That code is not valid, or the trip has expired.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Join failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <Text style={styles.label}>Your name</Text>
      <TextInput
        value={name}
        onChangeText={(t) => {
          setName(t);
          setError(null);
        }}
        placeholder="What the others will see on the map"
        placeholderTextColor={colors.textFaint}
        maxLength={40}
        autoCapitalize="words"
        style={styles.nameInput}
        accessibilityLabel="Your name"
      />

      <Text style={styles.label}>Trip code</Text>
      <TextInput
        value={code}
        onChangeText={(t) => {
          setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8));
          setError(null);
        }}
        placeholder={hasSupabaseConfig() ? 'K7QP2M4X' : PARTY.inviteCode}
        placeholderTextColor={colors.textFaint}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={8}
        style={styles.input}
        accessibilityLabel="Trip code"
        onSubmitEditing={() => void submit()}
      />

      <Text style={styles.hint}>
        Eight characters, no I, L, O or U — so nothing is ambiguous when it's read aloud in the
        wind. Paste a Trailmates invite link here if you have one.
        {hasSupabaseConfig()
          ? ''
          : ` For this demo, use ${PARTY.inviteCode}.`}
      </Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        onPress={() => void submit()}
        accessibilityRole="button"
        disabled={busy}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.primaryText}>Join trip</Text>
        )}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Scan QR to join"
        onPress={() => router.push('/onboarding/scan')}
        style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryText}>Scan QR instead</Text>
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
  nameInput: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 48,
    color: colors.text,
    ...type.body,
  },
  hint: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  error: { color: colors.danger, ...type.label },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    marginTop: space.sm,
    minHeight: 56,
    justifyContent: 'center',
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  secondary: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  secondaryText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.75 },
});
