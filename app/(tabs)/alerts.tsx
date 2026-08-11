import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SOSButton } from '@/components/SOSButton';
import { useSOS } from '@/hooks/useSOS';
import { clockTime, relativeAge } from '@/lib/format';
import { colors, radius, space, type } from '@/lib/theme';

export default function AlertsScreen() {
  const { events, active, acksFor, otherMemberCount, selfId, raise, resolve, acknowledge, nameFor } =
    useSOS();

  const callEmergency = () => {
    // 112 works across the UK and the EU. The app dials; it does not place the
    // call itself and sends nothing to the emergency services.
    Linking.openURL('tel:112').catch(() => {
      Alert.alert('Cannot open the dialler', 'Dial 112 or 999 from your phone app.');
    });
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {active ? (
        <View style={styles.activeCard}>
          <Text style={styles.activeTitle}>
            {active.userId === selfId ? 'Your SOS is live' : `${nameFor(active.userId)} needs help`}
          </Text>
          <Text style={styles.activeMeta}>
            Raised {relativeAge(Date.now() - active.createdAt)} ·{' '}
            {acksFor(active.id).length} of {otherMemberCount} acknowledged
          </Text>

          <View style={styles.ackList}>
            {acksFor(active.id).map((a) => (
              <Text key={a.userId} style={styles.ackItem}>
                {a.displayName} — {clockTime(a.ackedAt)}
              </Text>
            ))}
            {acksFor(active.id).length === 0 ? (
              <Text style={styles.ackWaiting}>Waiting for the party to acknowledge…</Text>
            ) : null}
          </View>

          <View style={styles.actions}>
            {active.userId !== selfId ? (
              <Pressable
                onPress={() => acknowledge(active.id)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.button, styles.buttonPrimary, pressed && styles.pressed]}
              >
                <Text style={styles.buttonPrimaryText}>Acknowledge</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => resolve(active.id)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              <Text style={styles.buttonText}>Mark resolved</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <SOSButton onTrigger={raise} />
      )}

      <Pressable
        onPress={callEmergency}
        accessibilityRole="button"
        style={({ pressed }) => [styles.callRow, pressed && styles.pressed]}
      >
        <View style={styles.callBody}>
          <Text style={styles.callTitle}>Call 112</Text>
          <Text style={styles.callSub}>Opens your phone's dialler. Works across the UK and EU.</Text>
        </View>
        <Text style={styles.callChevron}>›</Text>
      </Pressable>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>No-movement check-in</Text>
        <Text style={styles.sectionBody}>
          Ask the party to check on you if you stop moving for a set time. Arrives in Phase 6.
        </Text>
        <Text style={styles.badge}>Not built yet</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Past alerts</Text>
        {events.length === 0 ? (
          <Text style={styles.sectionBody}>Nothing raised on this trip.</Text>
        ) : (
          events.map((e) => (
            <View key={e.id} style={styles.historyRow}>
              <View style={styles.historyBody}>
                <Text style={styles.historyTitle}>{nameFor(e.userId)}</Text>
                <Text style={styles.historyMeta}>
                  {clockTime(e.createdAt)} · {acksFor(e.id).length} acknowledged
                </Text>
              </View>
              <Text style={[styles.historyState, e.resolvedAt ? styles.resolved : styles.live]}>
                {e.resolvedAt ? 'Resolved' : 'Live'}
              </Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  activeCard: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 2,
    borderColor: colors.danger,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  activeTitle: { color: colors.danger, ...type.title },
  activeMeta: { color: colors.textSoft, ...type.label },
  ackList: { gap: 2, marginTop: space.sm },
  ackItem: { color: colors.text, ...type.caption },
  ackWaiting: { color: colors.textFaint, ...type.caption, fontStyle: 'italic' },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  button: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  buttonPrimary: { backgroundColor: colors.danger, borderColor: colors.danger },
  buttonText: { color: colors.text, ...type.label },
  buttonPrimaryText: { color: '#fff', ...type.label },
  pressed: { opacity: 0.7 },
  callRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
  },
  callBody: { flex: 1, gap: 2 },
  callTitle: { color: colors.text, ...type.heading },
  callSub: { color: colors.textFaint, ...type.caption, lineHeight: 15 },
  callChevron: { color: colors.textFaint, fontSize: 22 },
  section: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.sm },
  sectionTitle: { color: colors.text, ...type.heading },
  sectionBody: { color: colors.textFaint, ...type.body, lineHeight: 20 },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceRaised,
    color: colors.textFaint,
    ...type.caption,
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  historyBody: { flex: 1, gap: 1 },
  historyTitle: { color: colors.text, ...type.label },
  historyMeta: { color: colors.textFaint, ...type.caption },
  historyState: { ...type.caption },
  resolved: { color: colors.textFaint },
  live: { color: colors.danger },
});
