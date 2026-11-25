import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { formatAltitudeDelta } from '@/lib/altitude';
import { compassPoint, formatDistance } from '@/lib/bearing';
import { batteryLabel, initials, relativeAge } from '@/lib/format';
import { memberIndex } from '@/lib/mockData';
import { colors, pinColor, radius, space, type } from '@/lib/theme';
import type { Buddy } from '@/types/party';

export function BuddyRow({ buddy }: { buddy: Buddy }) {
  const router = useRouter();
  const colour = pinColor(memberIndex(buddy.membership.userId));
  const lowBattery = (buddy.position?.batteryLevel ?? 1) < 0.25;
  const userId = buddy.membership.userId;
  const avatar = buddy.membership.avatarUrl;

  const showOnMap = () => {
    router.push({
      pathname: '/(tabs)/map',
      params: { focus: userId, t: String(Date.now()) },
    });
  };

  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => router.push(`/buddy/${userId}`)}
        accessibilityRole="button"
        accessibilityLabel={`${buddy.membership.displayName}, open details`}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}
      >
        <View style={[styles.avatar, { backgroundColor: colour }, buddy.isStale && styles.faded]}>
          {avatar ? (
            <Image source={{ uri: avatar }} style={styles.avatarImage} />
          ) : (
            <Text style={styles.avatarText}>{initials(buddy.membership.displayName)}</Text>
          )}
        </View>

        <View style={styles.middle}>
          <Text style={styles.name}>{buddy.membership.displayName}</Text>
          <View style={styles.metaRow}>
            <Text style={[styles.meta, buddy.isStale && styles.metaStale]}>
              {buddy.isStale && lowBattery
                ? `Stale · low battery ${batteryLabel(buddy.position?.batteryLevel ?? null)}`
                : buddy.isStale
                  ? `Stale · ${relativeAge(buddy.ageMs)}`
                  : lowBattery
                    ? `Low battery · ${batteryLabel(buddy.position?.batteryLevel ?? null)}`
                    : relativeAge(buddy.ageMs)}
            </Text>
            {!buddy.isStale && !lowBattery ? (
              <>
                <Text style={styles.dot}>·</Text>
                <Text style={styles.meta}>
                  {batteryLabel(buddy.position?.batteryLevel ?? null)}
                </Text>
              </>
            ) : null}
            {buddy.membership.status ? (
              <>
                <Text style={styles.dot}>·</Text>
                <Text style={styles.metaStatus}>
                  {buddy.membership.status === 'resting'
                    ? 'Resting'
                    : buddy.membership.status === 'at_camp'
                      ? 'At camp'
                      : buddy.membership.status === 'going_ahead'
                        ? 'Going ahead'
                        : 'Turning back'}
                </Text>
              </>
            ) : null}
            {buddy.altitudeConfidence === 'gps' ? (
              <>
                <Text style={styles.dot}>·</Text>
                <Text style={styles.meta}>GPS alt</Text>
              </>
            ) : null}
          </View>
        </View>

        <View style={styles.right}>
          <Text style={styles.distance}>{formatDistance(buddy.distanceM)}</Text>
          <Text style={styles.bearing}>
            {buddy.bearingDeg == null ? '—' : compassPoint(buddy.bearingDeg)}
            {'  '}
            {formatAltitudeDelta({
              deltaM: buddy.altitudeDeltaM,
              confidence: buddy.altitudeConfidence,
            })}
          </Text>
        </View>
      </Pressable>

      <Pressable
        onPress={showOnMap}
        accessibilityRole="button"
        accessibilityLabel={`Show ${buddy.membership.displayName} on map`}
        disabled={!buddy.position}
        style={({ pressed }) => [
          styles.locate,
          !buddy.position && styles.locateDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="locate" size={20} color={buddy.position ? colors.accent : colors.textFaint} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: space.sm,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
  },
  locate: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
  },
  locateDisabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  faded: { opacity: 0.45 },
  avatarImage: { width: 42, height: 42 },
  avatarText: { color: '#0B0F14', fontSize: 14, fontWeight: '700' },
  middle: { flex: 1, gap: 2 },
  name: { color: colors.text, ...type.heading },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  meta: { color: colors.textFaint, ...type.caption },
  metaStale: { color: colors.warn },
  metaWarn: { color: colors.warn },
  metaStatus: { color: colors.accent, ...type.caption },
  dot: { color: colors.textFaint, ...type.caption },
  right: { alignItems: 'flex-end', gap: 2 },
  distance: { color: colors.text, fontSize: 17, fontWeight: '600' },
  bearing: { color: colors.textSoft, ...type.caption },
});
