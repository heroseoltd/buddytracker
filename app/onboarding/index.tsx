import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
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
import { showDialog } from '@/lib/dialog';
import { getMyNameSync, loadMyName, setMyName } from '@/lib/myName';
import { routeSummaryLine } from '@/lib/routeSummary';
import { getSavedTrips, loadSavedTrips, subscribeSavedTrips } from '@/lib/savedTrips';
import { defaultTripName, startTrip } from '@/lib/startTrip';
import { getState, isOnTrip, leaveParty, subscribe } from '@/lib/store';
import { hasSupabaseConfig } from '@/lib/supabase';
import { colors, radius, space, type } from '@/lib/theme';
import { formatPlanWhen, isPlanPast } from '@/lib/tripPlanModel';
import { getTripPlans, loadTripPlans, subscribeTripPlans } from '@/lib/tripPlans';

/**
 * Home. Three questions, top to bottom: are you going now, what have you got
 * planned, and do you want to plan something.
 *
 * Decorative layers are position:absolute with fixed SVG sizes — never
 * width/height 100% inside the flex tree (that ate the layout on device and
 * shoved the buttons under the nav bar). Buttons sit in normal flow, opaque.
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [askingName, setAskingName] = useState(false);
  const onTrip = useSyncExternalStore(subscribe, isOnTrip, () => false);
  const liveName = useSyncExternalStore(
    subscribe,
    () => (isOnTrip() ? getState().party.name : ''),
    () => ''
  );
  const plans = useSyncExternalStore(subscribeTripPlans, getTripPlans, getTripPlans);
  const savedTrips = useSyncExternalStore(subscribeSavedTrips, getSavedTrips, getSavedTrips);
  const now = Date.now();
  const upcoming = useMemo(
    () => plans.filter((p) => !isPlanPast(p, now)).slice(0, 4),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plans]
  );
  const routeCount = useMemo(
    () => savedTrips.filter((t) => t.kind !== 'completed').length,
    [savedTrips]
  );

  useEffect(() => {
    void loadTripPlans();
    void loadSavedTrips();
    void loadMyName();
  }, []);

  /** First trip on this phone: ask who you are before naming the trip. */
  const beginNaming = () => {
    if (getMyNameSync()) setNaming(true);
    else setAskingName(true);
  };

  const goToMap = () => router.replace('/(tabs)/map');

  const createAndEnter = async (partyName: string) => {
    setError(null);
    setBusy(true);
    const result = await startTrip({ name: partyName });
    setBusy(false);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    goToMap();
  };

  const startNow = () => {
    if (onTrip) {
      showDialog(
        `Already on ${liveName || 'a trip'}`,
        'Carry on with that trip, or leave it and start a new one.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Leave it and start new', onPress: beginNaming },
          { text: 'Carry on', onPress: goToMap },
        ]
      );
      return;
    }
    beginNaming();
  };

  const leaveCurrent = () => {
    showDialog('Leave this trip?', 'The others stop seeing your position. You can rejoin with the code.', [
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
        visible={askingName}
        title="What's your name?"
        message="This is what the others see next to your pin on the map."
        initialName=""
        placeholder="Your name"
        confirmLabel="Next"
        onCancel={() => setAskingName(false)}
        onConfirm={(name) => {
          setAskingName(false);
          void setMyName(name).then(() => setNaming(true));
        }}
      />
      <NameTripModal
        visible={naming}
        title="Name this trip"
        message="Starts now and shares your position with the people who join."
        initialName={defaultTripName()}
        placeholder="Trip name"
        confirmLabel="Start trip"
        onCancel={() => setNaming(false)}
        onConfirm={(name) => {
          setNaming(false);
          void createAndEnter(name);
        }}
      />
      <LinearGradient
        colors={[brandColors.night, brandColors.mist, brandColors.night, brandColors.night]}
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
            strokeOpacity={0.14}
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
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.hero}>
          <BrandMark size={56} />
          <Text style={styles.title}>{APP_NAME}</Text>
          <Text style={styles.strap}>{APP_TAGLINE}</Text>
        </View>

        {/* 1. Going now */}
        <View style={styles.section}>
          {onTrip ? (
            <View style={styles.liveCard}>
              <View style={styles.liveDot} />
              <View style={styles.flex}>
                <Text style={styles.liveTitle} numberOfLines={1}>
                  {liveName || 'Trip in progress'}
                </Text>
                <Text style={styles.liveSub}>You are on this trip now.</Text>
              </View>
            </View>
          ) : (
            <Text style={styles.sectionTitle}>Going out now?</Text>
          )}

          {onTrip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Continue trip ${liveName}`}
              disabled={busy}
              onPress={goToMap}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            >
              <Ionicons name="map" size={20} color={brandColors.night} />
              <Text style={styles.primaryText}>Continue trip</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a trip now"
              disabled={busy}
              onPress={startNow}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            >
              {busy ? (
                <ActivityIndicator color={brandColors.night} />
              ) : (
                <>
                  <Ionicons name="play" size={20} color={brandColors.night} />
                  <Text style={styles.primaryText}>Start a trip</Text>
                </>
              )}
            </Pressable>
          )}

          <View style={styles.row}>
            <Tile
              icon="qr-code-outline"
              label="Scan to join"
              sub="Someone's QR code"
              onPress={() => router.push('/onboarding/scan')}
            />
            <Tile
              icon="keypad-outline"
              label="Join with a code"
              sub="Type the 8 letters"
              onPress={() => router.push('/onboarding/join')}
            />
          </View>
          {onTrip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Leave current trip"
              disabled={busy}
              onPress={leaveCurrent}
              style={styles.leave}
              hitSlop={8}
            >
              <Text style={styles.leaveText}>Leave this trip</Text>
            </Pressable>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>

        {/* 2. Planned */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Planned trips</Text>
          {upcoming.length === 0 ? (
            <Text style={styles.empty}>
              Nothing planned yet. Set the day, the meeting place and the route, then start it with
              one tap when you get there.
            </Text>
          ) : (
            upcoming.map((plan) => {
              const route = savedTrips.find((t) => t.id === plan.routeId);
              return (
                <Pressable
                  key={plan.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open plan ${plan.name}`}
                  onPress={() => router.push({ pathname: '/trip-plan', params: { id: plan.id } })}
                  style={({ pressed }) => [styles.planRow, pressed && styles.pressed]}
                >
                  <Ionicons name="calendar-outline" size={22} color={brandColors.teal} />
                  <View style={styles.flex}>
                    <Text style={styles.planName} numberOfLines={1}>
                      {plan.name || 'Walk'}
                    </Text>
                    <Text style={styles.planMeta} numberOfLines={1}>
                      {[formatPlanWhen(plan.startAt, now), route ? routeSummaryLine(route) : 'No route']
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                </Pressable>
              );
            })
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan a trip"
            onPress={() => router.push('/trip-plan')}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={20} color={colors.text} />
            <Text style={styles.secondaryText}>Plan a trip</Text>
          </Pressable>
        </View>

        {/* 3. Routes and the map */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Routes and map</Text>
          <View style={styles.row}>
            <Tile
              icon="create-outline"
              label="Plan a route"
              sub={routeCount > 0 ? `${routeCount} saved` : 'Draw one on the map'}
              onPress={() => router.push('/plan')}
            />
            <Tile
              icon="map-outline"
              label="Open the map"
              sub="Just you, not shared"
              onPress={goToMap}
            />
          </View>
        </View>

        <View style={styles.foot}>
          {!hasSupabaseConfig() ? (
            <Text style={styles.hint}>
              Demo mode — no Supabase keys. “Start a trip” loads the Scafell example party.
            </Text>
          ) : null}
          <Text style={styles.disclaimer}>{APP_DISCLAIMER}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function Tile({
  icon,
  label,
  sub,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sub: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileSub} numberOfLines={1}>
        {sub}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: brandColors.night,
  },
  flex: { flex: 1 },
  trailWash: {
    position: 'absolute',
    top: 48,
    left: -20,
    right: 0,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: space.xl,
    gap: space.xl,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  hero: {
    gap: space.sm,
    paddingTop: space.md,
  },
  title: {
    color: colors.text,
    fontSize: 34,
    lineHeight: 42,
    fontWeight: '800',
    letterSpacing: -1.2,
    includeFontPadding: false,
  },
  strap: {
    color: colors.textSoft,
    fontSize: 15,
    lineHeight: 22,
    maxWidth: 340,
    includeFontPadding: false,
  },
  section: { gap: space.md },
  sectionTitle: { color: colors.text, ...type.heading },
  row: { flexDirection: 'row', gap: space.md },
  primary: {
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: brandColors.teal,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    minHeight: 58,
    justifyContent: 'center',
  },
  primaryText: { color: brandColors.night, fontSize: 17, fontWeight: '800' },
  secondary: {
    flexDirection: 'row',
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  tile: {
    flex: 1,
    gap: 2,
    padding: space.md,
    minHeight: 92,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    justifyContent: 'center',
  },
  tileLabel: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600', marginTop: space.xs },
  tileSub: { color: colors.textFaint, ...type.caption },
  liveCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: brandColors.teal,
  },
  liveDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.ok },
  liveTitle: { color: colors.text, ...type.heading },
  liveSub: { color: colors.textSoft, ...type.label },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    minHeight: 60,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  planName: { color: colors.text, ...type.heading },
  planMeta: { color: colors.textSoft, ...type.label },
  empty: { color: colors.textSoft, ...type.label },
  pressed: { opacity: 0.75 },
  error: { color: colors.danger, ...type.label },
  hint: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  leave: {
    paddingVertical: space.sm,
    alignItems: 'center',
  },
  leaveText: { color: colors.textFaint, ...type.label },
  foot: { gap: space.sm },
  disclaimer: {
    color: colors.textFaint,
    ...type.caption,
    lineHeight: 16,
  },
});
