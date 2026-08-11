import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { CompassCard } from '@/components/CompassCard';
import { useBuddy } from '@/hooks/usePartyPositions';
import { batteryLabel, relativeAge, speedLabel } from '@/lib/format';
import { colors, radius, space, type } from '@/lib/theme';

export default function BuddyDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { buddy } = useBuddy(id);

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

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: buddy.membership.displayName }} />

      <CompassCard buddy={buddy} />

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
          label="Altitude source"
          value={buddy.altitudeConfidence === 'barometric' ? 'Barometer' : 'GPS'}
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
          : 'This device has no barometer, so the altitude difference falls back to GPS — rounded to 10m and easily 10–30m out.'}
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
  content: { padding: space.lg, gap: space.xl, paddingTop: space.xl, paddingBottom: space.xxl },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  detailLabel: { color: colors.textSoft, ...type.label },
  detailValue: { color: colors.text, ...type.body },
  staleBanner: {
    backgroundColor: '#2A2110',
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
