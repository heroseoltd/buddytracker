import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { SOSButton } from '@/components/SOSButton';
import { useCheckIn } from '@/hooks/useCheckIn';
import { useParty } from '@/hooks/useParty';
import { usePartyInvites } from '@/hooks/usePartyInvites';
import { useSOS } from '@/hooks/useSOS';
import { clockTime, relativeAge } from '@/lib/format';
import { memberStatusLabel } from '@/lib/memberStatus';
import { osGridRefFor } from '@/lib/osGrid';
import { colors, radius, space, type } from '@/lib/theme';
import { showDialog } from '@/lib/dialog';

const TIMEOUT_OPTIONS = [15, 30, 45, 60];

/** SOS / check-in / Call 112 / past alerts — no outer ScrollView (Profile wraps it). */
export function AlertsPanel() {
  const { self, onTrip } = useParty();
  const { incoming, accept, decline } = usePartyInvites();
  const { events, active, acksFor, otherMemberCount, selfId, raise, resolve, acknowledge, nameFor } =
    useSOS();
  const {
    settings: checkIn,
    promptOpen,
    msUntilPrompt,
    pausedByStatus,
    pauseStatus,
    setSettings,
    dismissPrompt,
    escalateToSos,
    pauseAsResting,
    pauseAsAtCamp,
    resumeFromPause,
  } = useCheckIn();

  const canResolve = !!active && (active.userId === selfId || self?.role === 'owner');

  // Where the alarm was raised, in the form a rescue team asks for.
  const [copied, setCopied] = useState(false);
  const sosLatLng =
    active && active.lat != null && active.lng != null
      ? `${active.lat.toFixed(5)}, ${active.lng.toFixed(5)}`
      : null;
  const sosGrid =
    active && active.lat != null && active.lng != null
      ? osGridRefFor(active.lat, active.lng, 8)
      : null;
  const copyPosition = () => {
    const text = sosGrid ? `${sosGrid} (${sosLatLng})` : sosLatLng;
    if (!text) return;
    void Clipboard.setStringAsync(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  };

  const callEmergency = () => {
    Linking.openURL('tel:112').catch(() => {
      showDialog('Cannot open the dialler', 'Dial 112 or 999 from your phone app.');
    });
  };

  const minsLeft =
    msUntilPrompt == null ? null : Math.max(1, Math.ceil(msUntilPrompt / 60_000));

  return (
    <View style={styles.root}>
      {incoming.length > 0 ? (
        <View style={styles.inviteSection}>
          <Text style={styles.sectionTitle}>Trip invites</Text>
          <Text style={styles.sectionBody}>
            Someone invited you in Trailmates — accept to join their trip on this phone.
          </Text>
          {incoming.map((inv) => (
            <View key={inv.id} style={styles.inviteCard}>
              <Text style={styles.inviteTitle}>{inv.partyName}</Text>
              <Text style={styles.inviteMeta}>
                From {inv.inviterName} · {relativeAge(inv.createdAt)}
              </Text>
              <View style={styles.actions}>
                <Pressable
                  onPress={() => void accept(inv.id)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.button,
                    styles.inviteAccept,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.buttonPrimaryText}>Accept</Text>
                </Pressable>
                <Pressable
                  onPress={() => void decline(inv.id)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.button, pressed && styles.pressed]}
                >
                  <Text style={styles.buttonText}>Decline</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {promptOpen && onTrip ? (
        <View style={styles.promptCard}>
          <Text style={styles.promptTitle}>Are you OK?</Text>
          <Text style={styles.promptBody}>
            You have not moved for about {checkIn.timeoutMinutes} minutes. If you stopped on
            purpose, tap Resting or At camp — that pauses check-in until you clear it.
          </Text>
          <View style={styles.actionsWrap}>
            <Pressable
              onPress={dismissPrompt}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, styles.buttonPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.buttonPrimaryText}>I'm fine</Text>
            </Pressable>
            <Pressable
              onPress={pauseAsResting}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, styles.buttonPause, pressed && styles.pressed]}
            >
              <Text style={styles.buttonPauseText}>Resting</Text>
            </Pressable>
            <Pressable
              onPress={pauseAsAtCamp}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, styles.buttonPause, pressed && styles.pressed]}
            >
              <Text style={styles.buttonPauseText}>At camp</Text>
            </Pressable>
            <Pressable
              onPress={escalateToSos}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              <Text style={[styles.buttonText, { color: colors.danger }]}>Raise SOS</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {active ? (
        <View style={styles.activeCard}>
          <Text style={styles.activeTitle}>
            {active.userId !== selfId
              ? `${nameFor(active.userId)} needs help`
              : active.delivery === 'pending'
                ? 'SOS not sent yet'
                : active.delivery === 'failed'
                  ? 'SOS could not be sent'
                  : 'Your SOS is live'}
          </Text>
          <Text style={styles.activeMeta}>
            {active.type === 'no_movement' ? 'No-movement · ' : ''}
            Raised {relativeAge(Date.now() - active.createdAt)}
            {active.delivery
              ? ''
              : ` · ${acksFor(active.id).length} of ${otherMemberCount} acknowledged`}
          </Text>

          {sosLatLng ? (
            <Pressable
              onPress={copyPosition}
              accessibilityRole="button"
              accessibilityLabel={`Copy position ${sosGrid ?? sosLatLng}`}
              style={({ pressed }) => [styles.placeRow, pressed && styles.pressed]}
            >
              <View style={styles.placeBody}>
                <Text style={styles.placeLabel}>
                  {active.userId === selfId ? 'Where you raised it' : 'Where it was raised'}
                </Text>
                <Text style={styles.placeValue}>
                  {sosGrid ? `Grid ref ${sosGrid}` : sosLatLng}
                </Text>
                {sosGrid ? <Text style={styles.placeSub}>{sosLatLng}</Text> : null}
              </View>
              <Text style={styles.placeCopy}>{copied ? 'Copied' : 'Copy'}</Text>
            </Pressable>
          ) : (
            <Text style={styles.ackWaiting}>No position was available when this was raised.</Text>
          )}

          {active.delivery === 'pending' ? (
            <Text style={styles.ackWaiting}>
              No connection — your party has not been alerted yet. Trailmates keeps trying and
              sends it as soon as there is signal. If you need help now, call 112.
            </Text>
          ) : active.delivery === 'failed' ? (
            <Text style={styles.ackWaiting}>
              The server would not accept this alarm, so your party has not been alerted. You may
              no longer be in this trip. If you need help now, call 112.
            </Text>
          ) : (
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
          )}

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
            {canResolve ? (
              <Pressable
                onPress={() => resolve(active.id)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.button, pressed && styles.pressed]}
              >
                <Text style={styles.buttonText}>
                  {active.delivery === 'pending'
                    ? 'Cancel SOS'
                    : active.delivery === 'failed'
                      ? 'Dismiss'
                      : 'Mark resolved'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : onTrip ? (
        <SOSButton onTrigger={() => raise()} />
      ) : (
        <Text style={styles.sectionBody}>
          Party SOS is available once you start or join a trip. Call 112 still opens the dialler.
        </Text>
      )}

      <Pressable
        onPress={callEmergency}
        accessibilityRole="button"
        style={({ pressed }) => [styles.callRow, pressed && styles.pressed]}
      >
        <View style={styles.callBody}>
          <Text style={styles.callTitle}>Call 112</Text>
          <Text style={styles.callSub}>
            Opens your phone's dialler. Works across the UK and EU. On the hills in the UK, ask
            for Police, then Mountain Rescue, and give your grid reference.
          </Text>
        </View>
        <Text style={styles.callChevron}>›</Text>
      </Pressable>

      {onTrip ? (
      <View style={styles.section}>
        <View style={styles.switchRow}>
          <View style={styles.switchBody}>
            <Text style={styles.sectionTitle}>No-movement check-in</Text>
            <Text style={styles.sectionBody}>
              If you stop moving, we ask whether you are OK. Resting or At camp pauses this until
              you clear the status. No reply for 5 minutes raises a party SOS.
            </Text>
          </View>
          <Switch
            value={checkIn.enabled}
            onValueChange={(enabled) => void setSettings({ enabled })}
            trackColor={{ true: colors.accent, false: colors.line }}
            thumbColor="#fff"
          />
        </View>

        {checkIn.enabled ? (
          <>
            <Text style={styles.timeoutLabel}>If you stop on purpose</Text>
            <View style={styles.timeoutRow}>
              <Pressable
                onPress={pauseAsResting}
                style={[
                  styles.timeoutChip,
                  pauseStatus === 'resting' && styles.timeoutChipOn,
                ]}
              >
                <Text
                  style={[
                    styles.timeoutText,
                    pauseStatus === 'resting' && styles.timeoutTextOn,
                  ]}
                >
                  Resting
                </Text>
              </Pressable>
              <Pressable
                onPress={pauseAsAtCamp}
                style={[
                  styles.timeoutChip,
                  pauseStatus === 'at_camp' && styles.timeoutChipOn,
                ]}
              >
                <Text
                  style={[
                    styles.timeoutText,
                    pauseStatus === 'at_camp' && styles.timeoutTextOn,
                  ]}
                >
                  At camp
                </Text>
              </Pressable>
              {pausedByStatus ? (
                <Pressable onPress={resumeFromPause} style={styles.timeoutChip}>
                  <Text style={styles.timeoutText}>Clear · resume</Text>
                </Pressable>
              ) : null}
            </View>

            <Text style={styles.timeoutLabel}>Stillness timeout</Text>
            <View style={styles.timeoutRow}>
              {TIMEOUT_OPTIONS.map((m) => (
                <Pressable
                  key={m}
                  onPress={() => void setSettings({ timeoutMinutes: m })}
                  style={[
                    styles.timeoutChip,
                    checkIn.timeoutMinutes === m && styles.timeoutChipOn,
                  ]}
                >
                  <Text
                    style={[
                      styles.timeoutText,
                      checkIn.timeoutMinutes === m && styles.timeoutTextOn,
                    ]}
                  >
                    {m}m
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.sectionBody}>
              {pausedByStatus
                ? `Paused · ${memberStatusLabel(pauseStatus)}. Clear status when you move on.`
                : minsLeft == null
                  ? 'Waiting for movement…'
                  : `Next check-in in about ${minsLeft} min if you stay still.`}
            </Text>
          </>
        ) : null}
      </View>
      ) : null}

      {onTrip ? (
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
                  {e.type === 'no_movement' ? ' · no-movement' : ''}
                </Text>
              </View>
              <Text style={[styles.historyState, e.resolvedAt ? styles.resolved : styles.live]}>
                {e.resolvedAt ? 'Resolved' : 'Live'}
              </Text>
            </View>
          ))
        )}
      </View>
      ) : null}
    </View>
  );
}

export const alertsPanelStyles = StyleSheet.create({
  root: { gap: space.lg },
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
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.ground,
    borderWidth: 1,
    borderColor: colors.line,
  },
  placeBody: { flex: 1 },
  placeLabel: { color: colors.textSoft, ...type.caption },
  placeValue: { color: colors.text, ...type.title, letterSpacing: 0.5 },
  placeSub: { color: colors.textSoft, ...type.label },
  placeCopy: { color: colors.accent, ...type.label, fontWeight: '700' },
  ackList: { gap: 2, marginTop: space.sm },
  ackItem: { color: colors.text, ...type.caption },
  ackWaiting: { color: colors.textFaint, ...type.caption, fontStyle: 'italic' },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  actionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  button: {
    flexGrow: 1,
    flexBasis: '40%',
    minWidth: 120,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: space.md,
    alignItems: 'center',
  },
  buttonPrimary: { backgroundColor: colors.danger, borderColor: colors.danger },
  buttonPause: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  buttonText: { color: colors.text, ...type.label },
  buttonPrimaryText: { color: '#fff', ...type.label },
  buttonPauseText: { color: colors.text, ...type.label },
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
  promptCard: {
    backgroundColor: 'rgba(42,33,16,0.95)',
    borderWidth: 2,
    borderColor: colors.warn,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  promptTitle: { color: colors.warn, ...type.title },
  promptBody: { color: colors.textSoft, ...type.body, lineHeight: 20 },
  section: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.sm },
  inviteSection: { gap: space.sm },
  inviteCard: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.xs,
  },
  inviteTitle: { color: colors.text, ...type.heading, includeFontPadding: false },
  inviteMeta: { color: colors.textSoft, ...type.caption, includeFontPadding: false },
  inviteAccept: { backgroundColor: colors.accent, borderColor: colors.accent },
  sectionTitle: { color: colors.text, ...type.heading },
  sectionBody: { color: colors.textFaint, ...type.body, lineHeight: 20 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  switchBody: { flex: 1, gap: space.xs },
  timeoutLabel: { color: colors.textSoft, ...type.label, marginTop: space.sm },
  timeoutRow: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  timeoutChip: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  timeoutChipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  timeoutText: { color: colors.text, ...type.label },
  timeoutTextOn: { color: '#fff' },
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

const styles = alertsPanelStyles;
