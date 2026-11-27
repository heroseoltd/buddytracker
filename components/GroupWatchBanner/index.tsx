import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import type { GroupNotice } from '@/hooks/useGroupWatch';
import { showDialog } from '@/lib/dialog';
import { osGridRefFor } from '@/lib/osGrid';
import { getState, updatePartyBrief } from '@/lib/store';
import { colors, radius, space, type } from '@/lib/theme';
import { formatHm } from '@/lib/tripPlanModel';

const HOUR_MS = 60 * 60 * 1000;

/** Push the back-by time on by an hour for everyone on the trip. */
function addAnHour() {
  const { party } = getState();
  const next = Math.max(Date.now(), party.returnBy ?? Date.now()) + HOUR_MS;
  const result = updatePartyBrief({
    briefNotes: party.briefNotes,
    meetAt: party.meetAt,
    returnBy: next,
    emergencyContactName: party.emergencyContactName,
    emergencyContactPhone: party.emergencyContactPhone,
  });
  if (!result.ok) showDialog('Could not change the time', result.reason);
  else showDialog('Back-by time moved', `Now ${formatHm(next)} for everyone on the trip.`);
}

/** Open the phone's own messages app with a draft. The app sends nothing itself. */
function textContact() {
  const { party, positions, selfId } = getState();
  const phone = party.emergencyContactPhone?.trim();
  if (!phone) return;
  const me = positions[selfId];
  const where = me
    ? `We are at ${osGridRefFor(me.lat, me.lng, 8) ?? `${me.lat.toFixed(5)}, ${me.lng.toFixed(5)}`}.`
    : '';
  const body = `We're running late on "${party.name}" but all OK. ${where}`.trim();
  const sep = Platform.OS === 'ios' ? '&' : '?';
  Linking.openURL(`sms:${phone}${sep}body=${encodeURIComponent(body)}`).catch(() => {
    showDialog('Could not open messages', `Text or call ${phone} from your phone.`);
  });
}

/**
 * One line over the map when the group needs a look. Tap for the full list
 * and what to do about it.
 */
export function GroupWatchBanner({
  notices,
  onShowUser,
}: {
  notices: GroupNotice[];
  onShowUser: (userId: string) => void;
}) {
  if (notices.length === 0) return null;
  const first = notices[0];
  const more = notices.length - 1;

  const open = () => {
    const { party, memberships, selfId } = getState();
    const overdue = notices.some((n) => n.kind === 'overdue');
    const people = [...new Set(notices.map((n) => n.userId).filter((id): id is string => !!id && id !== selfId))];
    const nameOf = (id: string) => memberships.find((m) => m.userId === id)?.displayName ?? 'them';
    const contact = party.emergencyContactPhone?.trim()
      ? party.emergencyContactName?.trim() || 'the contact at home'
      : null;
    showDialog('Check on your group', notices.map((n) => `• ${n.text}`).join('\n'), [
      ...people.slice(0, 4).map((id) => ({
        text: `Show ${nameOf(id)} on the map`,
        onPress: () => onShowUser(id),
      })),
      ...(overdue ? [{ text: 'We are fine: add an hour', onPress: addAnHour }] : []),
      ...(overdue && contact ? [{ text: `Text ${contact}`, onPress: textContact }] : []),
      { text: 'Close', style: 'cancel' as const },
    ]);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${first.text}${more > 0 ? ` and ${more} more` : ''}. Open group check.`}
      onPress={open}
      style={({ pressed }) => [styles.wrap, pressed && styles.pressed]}
    >
      <Ionicons name="people-circle-outline" size={22} color={colors.warn} />
      <View style={styles.body}>
        <Text style={styles.text} numberOfLines={2}>
          {first.text}
        </Text>
        {more > 0 ? <Text style={styles.more}>and {more} more · tap to see</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSoft} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
    maxWidth: 400,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 48,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.97)',
    borderWidth: 1,
    borderColor: colors.warn,
  },
  body: { flex: 1 },
  text: { color: colors.text, ...type.label },
  more: { color: colors.textSoft, ...type.caption },
  pressed: { opacity: 0.8 },
});
