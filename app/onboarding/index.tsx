import { useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Path } from 'react-native-svg';

import { BrandMark } from '@/components/BrandMark';
import { NameTripModal } from '@/components/NameTripModal';
import { APP_DISCLAIMER, APP_NAME, APP_TAGLINE, brandColors } from '@/lib/brand';
import { getState, isOnTrip, leaveParty, subscribe } from '@/lib/store';
import { hasSupabaseConfig } from '@/lib/supabase';
import { colors, radius, space, type } from '@/lib/theme';

function defaultTripName(): string {
  return `${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} trip`;
}

function localDisplayName(): string {
  const { selfId, memberships } = getState();
  const name = memberships.find((m) => m.userId === selfId)?.displayName?.trim();
  if (name && name !== 'You') return name.slice(0, 40);
  return 'Host';
}

/**
 * Home screen. Decorative layers are position:absolute with fixed SVG sizes —
 * never width/height 100% inside the flex tree (that ate the layout on device
 * and shoved Start / Join under the nav bar). CTAs sit in normal flow, opaque.
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const onTrip = useSyncExternalStore(subscribe, isOnTrip, () => false);
  const liveName = useSyncExternalStore(
    subscribe,
    () => (isOnTrip() ? getState().party.name : ''),
    () => ''
  );

  const goToMap = () => router.replace('/(tabs)/map');

  const createAndEnter = async (partyName: string) => {
    const name = partyName.trim() || defaultTripName();
    setError(null);
    if (!hasSupabaseConfig()) {
      const { enterFixtureDemo } = await import('@/lib/store');
      enterFixtureDemo();
      goToMap();
      return;
    }
    setBusy(true);
    try {
      await leaveParty();
      const { ensureAnonSession, createPartyRemote } = await import('@/lib/supabase');
      const { enterLiveParty } = await import('@/lib/store');
      const userId = await ensureAnonSession();
      const displayName = localDisplayName();
      const { partyId, inviteCode } = await createPartyRemote(name, displayName);
      enterLiveParty({
        partyId,
        inviteCode,
        partyName: name,
        userId,
        displayName,
        role: 'owner',
      });
      goToMap();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create trip');
    } finally {
      setBusy(false);
    }
  };

  const startTrip = () => {
    if (onTrip) {
      Alert.alert(
        `Already on ${liveName || 'a trip'}`,
        'Continue that trip, or leave it and start a new one.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue trip', onPress: goToMap },
          { text: 'Leave & start new', onPress: () => setNaming(true) },
        ]
      );
      return;
    }
    setNaming(true);
  };

  const leaveCurrent = () => {
    Alert.alert('Leave trip?', 'You can join another code after this.', [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          void leaveParty()
            .catch((e) => setError(e instanceof Error ? e.message : 'Could not leave'))
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  return (
    <View style={styles.root}>
      <NameTripModal
        visible={naming}
        title="Name this trip"
        message="Only starts when you confirm. You can still open the map without a trip."
        initialName={defaultTripName()}
        confirmLabel="Start trip"
        onCancel={() => setNaming(false)}
        onConfirm={(name) => {
          setNaming(false);
          void createAndEnter(name);
        }}
      />
      <LinearGradient
        colors={[brandColors.night, brandColors.mist, '#0E1620', brandColors.night]}
        locations={[0, 0.35, 0.7, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <View pointerEvents="none" style={styles.trailWash}>
        <Svg width={420} height={640} viewBox="0 0 390 640">
          <Path
            d="M -20 120 C 80 80, 120 200, 200 240 C 280 280, 320 220, 420 260"
            stroke={brandColors.teal}
            strokeOpacity={0.1}
            strokeWidth={28}
            fill="none"
            strokeLinecap="round"
          />
          <Path
            d="M -40 420 C 60 380, 140 460, 220 500 C 300 540, 340 480, 430 520"
            stroke={brandColors.sky}
            strokeOpacity={0.09}
            strokeWidth={22}
            fill="none"
            strokeLinecap="round"
          />
        </Svg>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top, space.xl),
            paddingBottom: Math.max(insets.bottom, space.xl) + space.lg,
          },
        ]}
        bounces={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.hero}>
          <BrandMark size={72} />
          <Text style={styles.title}>{APP_NAME}</Text>
          <Text style={styles.strap}>{APP_TAGLINE}</Text>
        </View>

        <View style={styles.actions}>
          {onTrip ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Continue trip ${liveName}`}
                disabled={busy}
                onPress={goToMap}
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
              >
                <Text style={styles.primaryText}>Continue trip</Text>
              </Pressable>
              {liveName ? (
                <Text style={styles.liveHint}>This phone is still on {liveName}</Text>
              ) : null}
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open map without starting a trip"
              disabled={busy}
              onPress={goToMap}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            >
              <Text style={styles.primaryText}>Open map</Text>
            </Pressable>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start a trip"
            disabled={busy}
            onPress={() => void startTrip()}
            style={({ pressed }) => [
              onTrip ? styles.secondary : styles.secondary,
              pressed && styles.pressed,
            ]}
          >
            {busy && !onTrip ? (
              <ActivityIndicator color={colors.text} />
            ) : (
              <Text style={styles.secondaryText}>
                {onTrip ? 'Start a new trip' : 'Start a trip'}
              </Text>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scan QR to join a trip"
            onPress={() => router.push('/onboarding/scan')}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <View style={styles.secondaryRow}>
              <Ionicons name="qr-code-outline" size={22} color={colors.text} />
              <Text style={styles.secondaryText}>Scan QR to join</Text>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Join with a code"
            onPress={() => router.push('/onboarding/join')}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Join with a code</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan a route"
            onPress={() => router.push('/plan')}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Plan a route</Text>
          </Pressable>

          {onTrip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Leave current trip"
              disabled={busy}
              onPress={leaveCurrent}
              style={({ pressed }) => [styles.leave, pressed && styles.pressed]}
            >
              <Text style={styles.leaveText}>Leave current trip</Text>
            </Pressable>
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}
          {!hasSupabaseConfig() ? (
            <Text style={styles.hint}>
              Demo mode — no Supabase keys. Open map stays solo; Start a trip loads the Scafell
              fixture party.
            </Text>
          ) : (
            <Text style={styles.hint}>
              You are not on a trip until you start or join one. The map, planned routes and My
              trips work without sharing with a party.
            </Text>
          )}
        </View>

        <Text style={styles.disclaimer}>{APP_DISCLAIMER}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: brandColors.night,
  },
  trailWash: {
    position: 'absolute',
    top: 48,
    left: -20,
    right: 0,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: space.xl,
    justifyContent: 'space-between',
    gap: space.xl,
  },
  hero: {
    gap: space.md,
    paddingTop: space.xl,
  },
  title: {
    color: colors.text,
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '800',
    letterSpacing: -1.4,
    includeFontPadding: false,
  },
  strap: {
    color: colors.textSoft,
    fontSize: 16,
    lineHeight: 24,
    maxWidth: 320,
    includeFontPadding: false,
  },
  actions: {
    gap: space.md,
  },
  primary: {
    backgroundColor: brandColors.teal,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  primaryText: { color: brandColors.night, fontSize: 16, fontWeight: '700' },
  secondary: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: '#141A21',
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  secondaryText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  error: { color: colors.danger, ...type.label },
  hint: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  liveHint: { color: colors.textSoft, ...type.caption, lineHeight: 16, textAlign: 'center' },
  leave: {
    paddingVertical: space.sm,
    alignItems: 'center',
  },
  leaveText: { color: colors.textFaint, ...type.label },
  disclaimer: {
    color: colors.textFaint,
    ...type.caption,
    lineHeight: 16,
  },
});
