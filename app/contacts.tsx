import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useParty, useStore } from '@/hooks/useParty';
import {
  addContact,
  contactDetailLines,
  contactStatsLine,
  getContacts,
  inviteMessageFor,
  loadContacts,
  removeContact,
  subscribeContacts,
  type SavedContact,
} from '@/lib/contacts';
import { isLiveParty } from '@/lib/store';
import {
  formatDuration,
  formatElevation,
  formatTripDistance,
  summarizeTrail,
} from '@/lib/tripSummary';
import { colors, radius, space, type } from '@/lib/theme';
import { showDialog } from '@/lib/dialog';

export default function ContactsScreen() {
  const state = useStore();
  const { party, memberships } = useParty();
  const [contacts, setContacts] = useState<SavedContact[]>([]);
  const [newName, setNewName] = useState('');
  const live = isLiveParty();

  useEffect(() => {
    void loadContacts().then(setContacts);
  }, []);
  useEffect(() => subscribeContacts(() => setContacts(getContacts())), []);

  const onInvite = async (contact: SavedContact) => {
    if (!live) {
      showDialog(
        'Start a trip first',
        'Invites go to the trip you are on. Start or join one, then come back here.'
      );
      return;
    }
    if (contact.lastUserId) {
      const { inviteContactToParty } = await import('@/lib/partyInvites');
      const result = await inviteContactToParty(contact.lastUserId);
      if (result.status === 'invited') {
        showDialog(
          'Invite sent',
          `${contact.displayName} will see this trip invite in Trailmates (Profile → alerts).`
        );
        return;
      }
      if (result.status === 'already_member') {
        showDialog('Invite', `${contact.displayName} is already on this trip.`);
        return;
      }
      if (result.status !== 'error') {
        showDialog(
          'Invite',
          `Could not send in-app (${result.status.replace(/_/g, ' ')}). Sharing link instead.`
        );
      }
    }
    const message = inviteMessageFor(contact, party.inviteCode, party.name);
    try {
      await Share.share({ message });
    } catch {
      showDialog('Invite', message);
    }
  };

  const onAdd = async () => {
    try {
      await addContact(newName);
      setNewName('');
    } catch (e) {
      showDialog('Contacts', e instanceof Error ? e.message : 'Could not add');
    }
  };

  const thisTripWalk = (contact: SavedContact) => {
    if (!live || !contact.lastUserId) return null;
    const member = memberships.find(
      (m) => m.userId === contact.lastUserId && m.leftAt == null
    );
    if (!member) return null;
    const trail = state.trails[member.userId] ?? [];
    return summarizeTrail(trail, { startedAt: member.joinedAt, now: state.now });
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.intro}>
        People you have hiked with. Distance and ascent come from their track on trips you
        finished together — GPS altitude is noisy, so treat elevation as a guide.
      </Text>

      {contacts.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.rowTitle}>No hiking buddies yet</Text>
          <Text style={styles.rowSub}>
            They appear automatically from live trips. You can also add a name to invite later.
          </Text>
        </View>
      ) : (
        contacts.map((c) => {
          const liveWalk = thisTripWalk(c);
          return (
            <View key={c.id} style={styles.card}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Stats for ${c.displayName}`}
                onPress={() => showDialog(c.displayName, contactDetailLines(c, liveWalk).join('\n'))}
              >
                <Text style={styles.rowTitle}>{c.displayName}</Text>
                <Text style={styles.rowSub}>{contactStatsLine(c)}</Text>
                {c.lastPartyName ? (
                  <Text style={styles.rowSub}>Last trip: {c.lastPartyName}</Text>
                ) : null}
              </Pressable>
              <View style={styles.statsGrid}>
                <Stat label="Distance" value={formatTripDistance(c.totalDistanceM)} />
                <Stat label="Ascent" value={formatElevation(c.tripCount > 0 ? c.totalElevationGainM : null)} />
                <Stat
                  label="Trips"
                  value={c.tripCount > 0 ? String(c.tripCount) : '—'}
                />
                <Stat
                  label="Time"
                  value={c.totalDurationMs > 0 ? formatDuration(c.totalDurationMs) : '—'}
                />
              </View>
              {liveWalk ? (
                <Text style={styles.liveLine}>
                  This trip: {formatTripDistance(liveWalk.distanceM)}
                  {liveWalk.elevationGainM != null
                    ? ` · ↑ ${Math.round(liveWalk.elevationGainM)} m`
                    : ''}
                  {' · '}
                  {formatDuration(liveWalk.durationMs)}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => showDialog(c.displayName, contactDetailLines(c, liveWalk).join('\n'))}
                >
                  <Text style={styles.linkAction}>Stats</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void onInvite(c)}>
                  <Text style={styles.linkAction}>{c.lastUserId ? 'Invite' : 'Share'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${c.displayName}`}
                  onPress={() => {
                    showDialog('Remove?', `"${c.displayName}"`, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Remove',
                        style: 'destructive',
                        onPress: () => void removeContact(c.id),
                      },
                    ]);
                  }}
                >
                  <Text style={styles.destructive}>Remove</Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Add a name</Text>
        <Text style={styles.rowSub}>
          For someone who has not been on a trip with you yet. Invite sends a share message until
          you walk together.
        </Text>
        <View style={styles.addRow}>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="Display name"
            placeholderTextColor={colors.textFaint}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => void onAdd()}
            disabled={!newName.trim()}
            style={({ pressed }) => [
              styles.button,
              styles.addBtn,
              !newName.trim() && styles.buttonDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.buttonText}>Add</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  intro: { color: colors.textSoft, ...type.body },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
  },
  cardTitle: { color: colors.text, ...type.heading },
  rowTitle: { color: colors.text, ...type.heading },
  rowSub: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  liveLine: { color: colors.ok, ...type.caption },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  statCell: {
    minWidth: '30%',
    flexGrow: 1,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.sm,
    padding: space.md,
    gap: 2,
  },
  statValue: { color: colors.text, ...type.heading },
  statLabel: { color: colors.textFaint, ...type.caption },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
  },
  linkAction: { color: colors.accent, ...type.label },
  destructive: { color: colors.danger, ...type.label },
  addRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  input: {
    flex: 1,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    minHeight: 44,
    color: colors.text,
    ...type.body,
    includeFontPadding: false,
  },
  button: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  addBtn: { paddingHorizontal: space.lg },
  buttonDisabled: { opacity: 0.4 },
  buttonText: { color: colors.text, ...type.label },
  pressed: { opacity: 0.7 },
});
