import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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

  // Navigates via the router rather than <Link asChild>. asChild clones this
  // Pressable, and the clone drops the function form of `style` — which
  // silently loses flexDirection and collapses the row into a column.
  return (
      <Pressable
        onPress={() => router.push(`/buddy/${buddy.membership.userId}`)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <View style={[styles.avatar, { backgroundColor: colour }, buddy.isStale && styles.faded]}>
          <Text style={styles.avatarText}>{initials(buddy.membership.displayName)}</Text>
        </View>

        <View style={styles.middle}>
          <Text style={styles.name}>{buddy.membership.displayName}</Text>
          <View style={styles.metaRow}>
            <Text style={[styles.meta, buddy.isStale && styles.metaStale]}>
              {relativeAge(buddy.ageMs)}
            </Text>
            <Text style={styles.dot}>·</Text>
            <Text style={[styles.meta, lowBattery && styles.metaWarn]}>
              {batteryLabel(buddy.position?.batteryLevel ?? null)}
            </Text>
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
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
  },
  pressed: { opacity: 0.7 },
  avatar: { width: 42, height: 42, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  faded: { opacity: 0.45 },
  avatarText: { color: '#0B0F14', fontSize: 14, fontWeight: '700' },
  middle: { flex: 1, gap: 2 },
  name: { color: colors.text, ...type.heading },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  meta: { color: colors.textFaint, ...type.caption },
  metaStale: { color: colors.warn },
  metaWarn: { color: colors.warn },
  dot: { color: colors.textFaint, ...type.caption },
  right: { alignItems: 'flex-end', gap: 2 },
  distance: { color: colors.text, fontSize: 17, fontWeight: '600' },
  bearing: { color: colors.textSoft, ...type.caption },
});
