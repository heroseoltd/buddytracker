import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CompassCard, useDeviceHeading } from '@/components/CompassCard';
import { useBuddy } from '@/hooks/usePartyPositions';
import { openInMaps } from '@/lib/navigate';
import { batteryLabel, relativeAge, speedLabel } from '@/lib/format';
import { colors, radius, space, type } from '@/lib/theme';

export default function BuddyDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { buddy, self } = useBuddy(id);
  const [lockMode, setLockMode] = useState(false);
  const deviceHeading = useDeviceHeading(lockMode, {
    heading: self?.heading ?? null,
    speed: self?.speed ?? null,
  });

  if (!buddy) {
    return (
      <View style={styles.missing}>
        <Stack.Screen options={{ title: 'Buddy' }} />
        <Text style={styles.missingTitle}>Not sharing</Text>
        <Text style={styles.missingBody}>
          This member has left the trip or paused sharing their position.
        </Text>
      </View>
    );
  }

  const showOnMap = () => {
    router.push({
      pathname: '/(tabs)/map',
      params: { focus: buddy.membership.userId, t: String(Date.now()) },
    });
  };

  const navigateThere = () => {
    if (!buddy.position) return;
    void openInMaps(
      buddy.position.lat,
      buddy.position.lng,
      buddy.membership.displayName
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: buddy.membership.displayName }} />

      <CompassCard buddy={buddy} lockMode={lockMode} deviceHeading={deviceHeading} />

      <Pressable
        accessibilityRole="button"
        onPress={() => setLockMode((v) => !v)}
        style={({ pressed }) => [
          styles.mapButton,
          lockMode && styles.lockActive,
          pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.mapButtonText, lockMode && styles.lockActiveText]}>
          {lockMode ? 'Compass lock on' : 'Point at buddy (compass lock)'}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={showOnMap}
        disabled={!buddy.position}
        style={({ pressed }) => [
          styles.mapButton,
          !buddy.position && styles.mapButtonDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.mapButtonText}>Show on map</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={navigateThere}
        disabled={!buddy.position}
        style={({ pressed }) => [
          styles.mapButton,
          !buddy.position && styles.mapButtonDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.mapButtonText}>Open in Maps</Text>
      </Pressable>

      {buddy.isStale ? (
        <View style={styles.staleBanner}>
          <Text style={styles.staleText}>
            No update for {relativeAge(buddy.ageMs)}. This position may be well out of date.
          </Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Detail label="Moving" value={speedLabel(buddy.position?.speed ?? null)} />
        <Detail label="Battery" value={batteryLabel(buddy.position?.batteryLevel ?? null)} />
        <Detail
          label="Status"
          value={
            buddy.membership.status === 'resting'
              ? 'Resting'
              : buddy.membership.status === 'at_camp'
                ? 'At camp'
                : buddy.membership.status === 'going_ahead'
                  ? 'Going ahead'
                  : buddy.membership.status === 'turning_back'
                    ? 'Turning back'
                    : '—'
          }
        />
        <Detail
          label="Altitude source"
          value={
            buddy.altitudeConfidence === 'barometric'
              ? 'Barometer'
              : buddy.altitudeConfidence === 'gps'
                ? 'GPS'
                : 'Unavailable'
          }
        />
        <Detail
          label="Fix accuracy"
          value={
            buddy.position?.accuracy == null ? '—' : `±${Math.round(buddy.position.accuracy)}m`
          }
        />
      </View>

      <Text style={styles.footnote}>
        {buddy.altitudeConfidence === 'barometric'
          ? 'Altitude difference comes from the pressure difference between your two barometers, which needs no sea-level reference as long as you are in the same weather.'
          : buddy.altitudeConfidence === 'gps'
            ? 'One or both of you have no barometer, so the altitude difference falls back to GPS — rounded to 10m and easily 10–30m out.'
            : 'Not enough altitude data yet from you or this buddy.'}
      </Text>
    </ScrollView>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.md, paddingTop: space.xl, paddingBottom: space.xxl },
  mapButton: {
    backgroundColor: colors.accentSoft,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  lockActive: { backgroundColor: colors.accent },
  lockActiveText: { color: colors.ground },
  mapButtonDisabled: { opacity: 0.4 },
  mapButtonText: { color: colors.accent, ...type.heading },
  pressed: { opacity: 0.7 },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  detailLabel: { color: colors.textSoft, ...type.label },
  detailValue: { color: colors.text, ...type.body },
  staleBanner: {
    backgroundColor: colors.warnSoft,
    borderWidth: 1,
    borderColor: colors.warn,
    borderRadius: radius.md,
    padding: space.md,
  },
  staleText: { color: colors.warn, ...type.caption, lineHeight: 16 },
  footnote: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
  missingTitle: { color: colors.text, ...type.title },
  missingBody: { color: colors.textFaint, ...type.body, textAlign: 'center' },
});
