import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { useParty } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { resetDemo } from '@/lib/store';
import { colors, radius, space, type } from '@/lib/theme';

export default function ProfileScreen() {
  const { party, self, isSharing, setSharing, isOnline, queuedWrites } = useParty();
  const { selfIsStale } = usePartyPositions();
  const [watchLink, setWatchLink] = useState<string | null>(null);
  const [notifyOnSos, setNotifyOnSos] = useState(false);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.name}>{self?.displayName ?? 'You'}</Text>
        <Text style={styles.sub}>
          {party.name} · {self?.role === 'owner' ? 'Trip owner' : 'Member'}
        </Text>
        <Text style={styles.code}>Invite code {party.inviteCode}</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchBody}>
            <Text style={styles.rowTitle}>Share my position</Text>
            <Text style={styles.rowSub}>
              Off means you stay in the trip but disappear from everyone's map. You can still
              see them.
            </Text>
          </View>
          <Switch
            value={isSharing}
            onValueChange={setSharing}
            trackColor={{ true: colors.accent, false: colors.line }}
            thumbColor="#fff"
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Device</Text>
        <Row label="Background location" value="Always — granted" tone="ok" />
        <Row label="Barometer" value="Present" tone="ok" />
        <Row
          label="Sync"
          value={isOnline ? 'Up to date' : `${queuedWrites} waiting`}
          tone={isOnline ? 'ok' : 'warn'}
        />
        <Row
          label="Your last fix"
          value={selfIsStale ? 'Stale' : 'Current'}
          tone={selfIsStale ? 'warn' : 'ok'}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Friends &amp; family</Text>
        <Text style={styles.rowSub}>
          A read-only link showing your position and status. No app needed, and it shows nothing
          else from the trip — not the chat, not the other members' details.
        </Text>

        {watchLink ? (
          <>
            <Text style={styles.link}>{watchLink}</Text>
            <View style={styles.switchRow}>
              <Text style={styles.rowTitle}>Notify them if I raise an SOS</Text>
              <Switch
                value={notifyOnSos}
                onValueChange={setNotifyOnSos}
                trackColor={{ true: colors.accent, false: colors.line }}
                thumbColor="#fff"
              />
            </View>
            <Pressable
              onPress={() => {
                setWatchLink(null);
                setNotifyOnSos(false);
              }}
              accessibilityRole="button"
            >
              <Text style={styles.destructive}>Revoke link</Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setWatchLink('buddytracker.app/w/8f3c1a9e4b2d')}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Create watch link</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your data</Text>
        <Text style={styles.rowSub}>
          Deletes your memberships, positions, location history and messages. Cannot be undone.
        </Text>
        <Pressable accessibilityRole="button">
          <Text style={styles.destructive}>Delete my data</Text>
        </Pressable>
      </View>

      <View style={styles.demoCard}>
        <Text style={styles.demoTitle}>Demo build</Text>
        <Text style={styles.demoBody}>
          No backend and no map tiles. The party walks a real route from fixture data; positions,
          distances and altitudes update on a timer. Supabase and Mapbox slot in behind the same
          hooks.
        </Text>
        <Pressable
          onPress={resetDemo}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>Reset demo</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone: 'ok' | 'warn' }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, tone === 'warn' && styles.rowValueWarn]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  cardTitle: { color: colors.text, ...type.heading },
  name: { color: colors.text, ...type.title },
  sub: { color: colors.textSoft, ...type.label },
  code: { color: colors.textFaint, ...type.caption, letterSpacing: 1.5 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.lg },
  switchBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, ...type.body },
  rowSub: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { color: colors.textSoft, ...type.label },
  rowValue: { color: colors.ok, ...type.label },
  rowValueWarn: { color: colors.warn },
  link: { color: colors.accent, ...type.label },
  button: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  buttonText: { color: colors.text, ...type.label },
  pressed: { opacity: 0.7 },
  destructive: { color: colors.danger, ...type.label },
  demoCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accentSoft,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
  },
  demoTitle: { color: colors.accent, ...type.caption, textTransform: 'uppercase' },
  demoBody: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
});
