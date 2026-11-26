import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';

import { NameTripModal } from '@/components/NameTripModal';
import { useParty } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { useTripStats } from '@/hooks/useTripStats';
import {
  contactStatsLine,
  getContacts,
  loadContacts,
  recordPartyMemberWalks,
  subscribeContacts,
  type SavedContact,
} from '@/lib/contacts';
import { parseGpx, routeDistanceM, formatRouteElevation, routeElevationStats } from '@/lib/gpx';
import { promptSendRouteToGarmin, exportSavedTripGpx, exportSelfTrackGpx, loadSelfTrackPoints } from '@/lib/exportGpx';
import { lookupElevations } from '@/lib/elevationLookup';
import { inviteDeepLink, inviteShareMessage } from '@/lib/invite';
import {
  getSavedTrips,
  loadSavedTrips,
  removeSavedTrip,
  renameSavedTrip,
  savedTripToTrack,
  saveCompletedTrip,
  saveTripFromTrack,
  subscribeSavedTrips,
  type SavedTrip,
} from '@/lib/savedTrips';
import {
  getExpeditionMode,
  loadPreferences,
  setExpeditionMode,
  subscribePreferences,
} from '@/lib/preferences';
import { hasSupabaseConfig } from '@/lib/supabase';
import { isOnTrip } from '@/lib/store';
import {
  addGpxTrack,
  clearGpxTracks,
  getState,
  isLiveParty,
  leaveParty,
  updatePartyBrief,
} from '@/lib/store';
import { endTripTitle, formatEndTripSummary } from '@/lib/tripEnd';
import { formatDuration, formatElevation, formatTripDistance } from '@/lib/tripSummary';
import { formatHm, parseTodayHm } from '@/lib/tripBrief';
import {
  createWatchLink,
  listActiveWatchLinks,
  revokeWatchLink,
  setWatchNotifyOnSos,
  watchViewerUrl,
  type WatchLink,
} from '@/lib/watchLinks';
import { colors, radius, space, type } from '@/lib/theme';
import { showDialog } from '@/lib/dialog';
import { routeSummaryLine } from '@/lib/routeSummary';
import { putRouteOnMap } from '@/lib/startTrip';
import { formatPlanWhen, isPlanPast } from '@/lib/tripPlanModel';
import { getTripPlans, loadTripPlans, subscribeTripPlans } from '@/lib/tripPlans';

type SectionId = 'trip' | 'plans' | 'people';

/** The tab was one scroll over four screens long; these are its three jobs. */
const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'trip', label: 'This trip' },
  { id: 'plans', label: 'Plans and routes' },
  { id: 'people', label: 'People and history' },
];

export default function TripScreen() {
  const router = useRouter();
  const { party, self, isSharing, setSharing, memberships, onTrip } = useParty();
  const { buddies, self: selfPos } = usePartyPositions();
  const tripStats = useTripStats();
  const [expedition, setExpedition] = useState(getExpeditionMode);
  const [watchLinks, setWatchLinks] = useState<WatchLink[]>([]);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [gpxCount, setGpxCount] = useState(() => getState().gpxTracks.length);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [renameTrip, setRenameTrip] = useState<SavedTrip | null>(null);
  // Open on what you are most likely here for: the trip you are on, or planning one.
  const [section, setSection] = useState<SectionId>(() => (isOnTrip() ? 'trip' : 'plans'));
  const [contacts, setContacts] = useState<SavedContact[]>([]);
  const [briefNotes, setBriefNotes] = useState(party.briefNotes ?? '');
  const [briefMeetHm, setBriefMeetHm] = useState(formatHm(party.meetAt));
  const [briefReturnHm, setBriefReturnHm] = useState(formatHm(party.returnBy));
  const [briefContactName, setBriefContactName] = useState(party.emergencyContactName ?? '');
  const [briefContactPhone, setBriefContactPhone] = useState(party.emergencyContactPhone ?? '');
  const [briefBusy, setBriefBusy] = useState(false);

  const isOwner = self?.role === 'owner';
  const plannedTrips = savedTrips.filter((t) => t.kind !== 'completed');
  const tripPlans = useSyncExternalStore(subscribeTripPlans, getTripPlans, getTripPlans);
  const upcomingPlans = useMemo(
    () => tripPlans.filter((p) => !isPlanPast(p, Date.now())).slice(0, 5),
    [tripPlans]
  );
  useEffect(() => {
    void loadTripPlans();
  }, []);
  const completedTrips = savedTrips.filter((t) => t.kind === 'completed');
  const live = hasSupabaseConfig();
  const invitePayload = inviteDeepLink(party.inviteCode);

  useEffect(() => {
    setBriefNotes(party.briefNotes ?? '');
    setBriefMeetHm(formatHm(party.meetAt));
    setBriefReturnHm(formatHm(party.returnBy));
    setBriefContactName(party.emergencyContactName ?? '');
    setBriefContactPhone(party.emergencyContactPhone ?? '');
  }, [
    party.briefNotes,
    party.meetAt,
    party.returnBy,
    party.emergencyContactName,
    party.emergencyContactPhone,
  ]);

  const refreshWatchLinks = useCallback(async () => {
    if (!live || !isOwner) {
      setWatchLinks([]);
      return;
    }
    try {
      setWatchLinks(await listActiveWatchLinks(party.id));
    } catch (e) {
      setWatchError(e instanceof Error ? e.message : 'Could not load watch links');
    }
  }, [live, isOwner, party.id]);

  useEffect(() => {
    void loadContacts().then(setContacts);
    void loadSavedTrips().then(setSavedTrips);
    void loadPreferences().then(() => setExpedition(getExpeditionMode()));
  }, []);

  useEffect(() => subscribeContacts(() => setContacts(getContacts())), []);
  useEffect(() => subscribeSavedTrips(() => setSavedTrips(getSavedTrips())), []);
  useEffect(
    () => subscribePreferences(() => setExpedition(getExpeditionMode())),
    []
  );

  useEffect(() => {
    void refreshWatchLinks();
  }, [refreshWatchLinks]);

  const memberKey = memberships.map((m) => `${m.userId}:${m.displayName}`).join('|');

  // Keep contacts warm from whoever is on this live trip — never the demo party.
  useEffect(() => {
    if (!isLiveParty()) return;
    const state = getState();
    void import('@/lib/contacts').then(({ rememberPartyMembers }) =>
      rememberPartyMembers({
        selfId: state.selfId,
        partyId: state.party.id,
        partyName: state.party.name,
        members: state.memberships.map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
        })),
      })
    );
  }, [buddies.length, party.id, party.name, memberKey]);

  const onCreateWatch = async () => {
    if (!live) {
      showDialog('Supabase required', 'Watch links need a live Supabase project.');
      return;
    }
    setWatchBusy(true);
    setWatchError(null);
    try {
      const link = await createWatchLink(party.id);
      setWatchLinks((prev) => [link, ...prev]);
    } catch (e) {
      setWatchError(e instanceof Error ? e.message : 'Could not create watch link');
    } finally {
      setWatchBusy(false);
    }
  };

  const onToggleNotify = async (link: WatchLink, value: boolean) => {
    setWatchLinks((prev) =>
      prev.map((l) => (l.id === link.id ? { ...l, notifyOnSos: value } : l))
    );
    try {
      await setWatchNotifyOnSos(link.id, value);
    } catch (e) {
      setWatchLinks((prev) =>
        prev.map((l) => (l.id === link.id ? { ...l, notifyOnSos: link.notifyOnSos } : l))
      );
      setWatchError(e instanceof Error ? e.message : 'Could not update notify setting');
    }
  };

  const onRevoke = async (link: WatchLink) => {
    setWatchBusy(true);
    try {
      await revokeWatchLink(link.id);
      setWatchLinks((prev) => prev.filter((l) => l.id !== link.id));
    } catch (e) {
      setWatchError(e instanceof Error ? e.message : 'Could not revoke link');
    } finally {
      setWatchBusy(false);
    }
  };

  const onShare = async (link: WatchLink) => {
    const url = watchViewerUrl(link.code);
    try {
      await Share.share({ message: `Follow our trip on Trailmates:\n${url}`, url });
    } catch {
      showDialog('Watch link', url);
    }
  };

  const onShareInvite = async () => {
    const message = inviteShareMessage(party.inviteCode, party.name);
    try {
      await Share.share({ message, url: invitePayload });
    } catch {
      showDialog('Invite code', party.inviteCode);
    }
  };

  const onCopyInviteCode = async () => {
    try {
      await Clipboard.setStringAsync(party.inviteCode);
      showDialog('Copied', `Invite code ${party.inviteCode}`);
    } catch {
      showDialog('Invite code', party.inviteCode);
    }
  };

  const onSaveBrief = () => {
    const meetAt = briefMeetHm.trim() ? parseTodayHm(briefMeetHm) : null;
    const returnBy = briefReturnHm.trim() ? parseTodayHm(briefReturnHm) : null;
    if (briefMeetHm.trim() && meetAt == null) {
      showDialog('Meet time', 'Use HH:MM (24-hour), e.g. 09:30');
      return;
    }
    if (briefReturnHm.trim() && returnBy == null) {
      showDialog('Return by', 'Use HH:MM (24-hour), e.g. 17:00');
      return;
    }
    setBriefBusy(true);
    const result = updatePartyBrief({
      briefNotes: briefNotes,
      meetAt,
      returnBy,
      emergencyContactName: briefContactName,
      emergencyContactPhone: briefContactPhone,
    });
    setBriefBusy(false);
    if (!result.ok) {
      showDialog('Trip brief', result.reason);
      return;
    }
    showDialog('Trip brief', 'Saved for everyone on this trip.');
  };

  const flushContactWalks = async () => {
    const state = getState();
    if (!isLiveParty()) return;
    await recordPartyMemberWalks({
      selfId: state.selfId,
      partyId: state.party.id,
      partyName: state.party.name,
      members: state.memberships.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        joinedAt: m.joinedAt,
      })),
      trails: state.trails,
    });
  };

  const archiveCompletedTrip = async (): Promise<SavedTrip> => {
    const points = await loadSelfTrackPoints();
    const stamp = new Date().toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
    const who = self?.displayName?.trim() || 'Walk';
    await flushContactWalks();
    return saveCompletedTrip({
      name: `${party.name} · ${who} · ${stamp}`,
      points,
      summary: tripStats,
      partyName: party.name,
      memberCount: memberships.filter((m) => m.leftAt == null).length,
    });
  };

  const goToOnboarding = async (_mode: 'leave' | 'new') => {
    try {
      await flushContactWalks();
    } catch {
      // Leaving still matters more than contact stats.
    }
    await leaveParty();
    router.replace('/onboarding');
  };

  const onExportTrack = async () => {
    try {
      const result = await exportSelfTrackGpx();
      showDialog(
        'Track exported',
        `${result.filename}\n${result.points} points — share or save from the system sheet.`
      );
    } catch (e) {
      showDialog('Export GPX', e instanceof Error ? e.message : 'Could not export');
    }
  };

  const confirmEndTrip = (mode: 'leave' | 'new') => {
    const summary = tripStats;
    const body =
      formatEndTripSummary(summary) +
      '\n\nThis walk is saved to Completed trips on this phone, then you leave the live party.';

    showDialog(endTripTitle(summary), body, [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave without saving',
        style: 'destructive',
        onPress: () => {
          void goToOnboarding(mode);
        },
      },
      {
        text: mode === 'new' ? 'Save & start new' : 'Save & end trip',
        onPress: () => {
          void (async () => {
            try {
              await archiveCompletedTrip();
              await goToOnboarding(mode);
            } catch (e) {
              showDialog(
                'Could not save',
                e instanceof Error ? e.message : 'Try again',
                [
                  { text: 'Stay', style: 'cancel' },
                  {
                    text: 'Leave anyway',
                    style: 'destructive',
                    onPress: () => void goToOnboarding(mode),
                  },
                ]
              );
            }
          })();
        },
      },
    ]);
  };

  const onLeave = () => confirmEndTrip('leave');
  const onStartNewTrip = () => confirmEndTrip('new');

  const onSaveLiveTrackToMyTrips = () => {
    void (async () => {
      try {
        await archiveCompletedTrip();
        showDialog('Saved', 'Snapshot stored under Completed trips on this phone.');
      } catch (e) {
        showDialog('Could not save', e instanceof Error ? e.message : 'Try again');
      }
    })();
  };

  const onImportGpx = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/gpx+xml', 'application/xml', 'text/xml', '*/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const res = await fetch(asset.uri);
      const xml = await res.text();
      const parsed = parseGpx(xml, asset.name ?? 'Imported route');
      if (!parsed) {
        showDialog('GPX', 'Could not find a track or route in that file.');
        return;
      }
      let track = parsed;
      if (!track.elevations) {
        const elev = await lookupElevations(track.coordinates);
        if (elev) track = { ...track, elevations: elev };
      }
      const dist = formatTripDistance(routeDistanceM(track.coordinates));
      const elevLabel = formatRouteElevation(routeElevationStats(track.elevations));
      const summary = elevLabel ? `${dist} · ${elevLabel}` : dist;
      showDialog('GPX ready', `"${track.name}" · ${summary}`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save to Routes',
          onPress: () => {
            void saveTripFromTrack(track, { name: track.name }).then(() => {
              showDialog('Saved', `"${track.name}" is in Routes.`);
            });
          },
        },
        {
          text: 'Put on this trip’s map',
          onPress: () => {
            addGpxTrack(track);
            setGpxCount(getState().gpxTracks.length);
            showDialog(
              'Shared',
              `${track.name} is on the party map${
                hasSupabaseConfig() ? '' : ' (this device only)'
              }.`
            );
          },
        },
        {
          text: 'Both',
          onPress: () => {
            addGpxTrack(track);
            setGpxCount(getState().gpxTracks.length);
            void saveTripFromTrack(track, { name: track.name });
            showDialog('Imported', `"${track.name}" saved and shared.`);
          },
        },
      ]);
    } catch (e) {
      showDialog('GPX', e instanceof Error ? e.message : 'Import failed');
    }
  };

  const onAddSavedTripToParty = (trip: SavedTrip) => {
    if (trip.coordinates.length < 2) {
      showDialog('Add to map', 'This entry has no track to overlay.');
      return;
    }
    const track = savedTripToTrack(trip);
    addGpxTrack(track);
    setGpxCount(getState().gpxTracks.length);
    showDialog(
      'Added to this trip',
      `"${trip.name}" · ${formatTripDistance(trip.distanceM)} is on the party map.`
    );
  };

  /** Put a saved route on the map and start following it. */
  const onWalkSavedTrip = (trip: SavedTrip) => {
    if (trip.coordinates.length < 2) {
      showDialog('Routes', 'This route has no line to follow.');
      return;
    }
    const { followName } = putRouteOnMap(savedTripToTrack(trip));
    setGpxCount(getState().gpxTracks.length);
    router.push({ pathname: '/(tabs)/map', params: { follow: followName, t: String(Date.now()) } });
  };

  const onRouteMore = (trip: SavedTrip) => {
    showDialog(trip.name, routeSummaryLine(trip), [
      {
        text: 'Plan a trip with this route',
        onPress: () => router.push({ pathname: '/trip-plan', params: { routeId: trip.id } }),
      },
      { text: 'Edit the route', onPress: () => onEditSavedTrip(trip) },
      { text: 'Rename', onPress: () => setRenameTrip(trip) },
      { text: 'Export as a GPX file', onPress: () => onExportSavedTrip(trip) },
      { text: 'Send to Garmin', onPress: () => onSendSavedTripToGarmin(trip) },
      { text: 'Delete', style: 'destructive' as const, onPress: () => onRemoveSavedTrip(trip) },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const onRemoveSavedTrip = (trip: SavedTrip) => {
    showDialog('Remove?', `"${trip.name}"`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          void removeSavedTrip(trip.id);
        },
      },
    ]);
  };

  const onConfirmRenameTrip = (name: string) => {
    if (!renameTrip) return;
    const id = renameTrip.id;
    setRenameTrip(null);
    void renameSavedTrip(id, name).catch((e) => {
      showDialog('Rename', e instanceof Error ? e.message : 'Could not rename');
    });
  };

  const onEditSavedTrip = (trip: SavedTrip) => {
    router.push({ pathname: '/plan', params: { tripId: trip.id } });
  };

  const onSendSavedTripToGarmin = (trip: SavedTrip) => {
    promptSendRouteToGarmin(trip);
  };

  const onExportSavedTrip = (trip: SavedTrip) => {
    void exportSavedTripGpx(trip)
      .then((r) => showDialog('Exported', `${r.filename} · ${r.points} points`))
      .catch((e) => showDialog('Export', e instanceof Error ? e.message : 'Export failed'));
  };

  return (
    <>
      <NameTripModal
        visible={renameTrip != null}
        title={renameTrip?.kind === 'completed' ? 'Rename trip' : 'Rename route'}
        initialName={renameTrip?.name ?? ''}
        confirmLabel="Rename"
        onCancel={() => setRenameTrip(null)}
        onConfirm={onConfirmRenameTrip}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.segments} accessibilityRole="tablist">
          {SECTIONS.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: section === s.id }}
              accessibilityLabel={s.label}
              onPress={() => setSection(s.id)}
              style={({ pressed }) => [
                styles.segment,
                section === s.id && styles.segmentOn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.segmentText, section === s.id && styles.segmentTextOn]}>
                {s.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {section === 'trip' ? (
        <>
        {!onTrip ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Not on a trip</Text>
            <Text style={styles.rowSub}>
              Start or join a trip to share your position with a group. Planned trips, routes
              and the map work without one.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/onboarding')}
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              <Text style={styles.buttonText}>Start or join</Text>
            </Pressable>
          </View>
        ) : (
        <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Invite to this trip</Text>
          <Text style={styles.rowSub}>
            Share the code or QR in the car park — they open Trailmates → Join, or tap the link if
            the app is installed.
          </Text>
          <Text style={styles.inviteCode} accessibilityLabel={`Invite code ${party.inviteCode}`}>
            {party.inviteCode}
          </Text>
          <View style={styles.inviteActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void onCopyInviteCode()}
              style={({ pressed }) => [styles.button, styles.inviteActionBtn, pressed && styles.pressed]}
            >
              <Text style={styles.buttonText}>Copy code</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void onShareInvite()}
              style={({ pressed }) => [styles.button, styles.inviteActionBtn, pressed && styles.pressed]}
            >
              <Text style={styles.buttonText}>Share invite</Text>
            </Pressable>
          </View>
          <View style={styles.qrWrap}>
            <QRCode
              value={invitePayload}
              size={168}
              // Dark on white with a quiet border: light-on-dark codes are
              // not in the QR standard and many phone cameras will not read them.
              backgroundColor="#FFFFFF"
              color="#000000"
              quietZone={12}
            />
          </View>
          <Text style={styles.rowSub}>QR opens Join with this code filled in.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Trip brief</Text>
          <Text style={styles.rowSub}>
            Visible to everyone on this trip. Group awareness only — the app does not contact
            emergency services.
          </Text>
          <Text style={styles.fieldLabel}>Notes</Text>
          <TextInput
            value={briefNotes}
            onChangeText={setBriefNotes}
            placeholder="Meet point, weather plan, bail-out…"
            placeholderTextColor={colors.textFaint}
            style={[styles.nameInput, styles.briefNotes]}
            multiline
            maxLength={500}
          />
          <View style={styles.briefTimeRow}>
            <View style={styles.briefTimeCol}>
              <Text style={styles.fieldLabel}>Meet (HH:MM)</Text>
              <TextInput
                value={briefMeetHm}
                onChangeText={setBriefMeetHm}
                placeholder="09:30"
                placeholderTextColor={colors.textFaint}
                style={styles.nameInput}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
            </View>
            <View style={styles.briefTimeCol}>
              <Text style={styles.fieldLabel}>Return by</Text>
              <TextInput
                value={briefReturnHm}
                onChangeText={setBriefReturnHm}
                placeholder="17:00"
                placeholderTextColor={colors.textFaint}
                style={styles.nameInput}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
            </View>
          </View>
          <Text style={styles.fieldLabel}>Emergency contact name</Text>
          <TextInput
            value={briefContactName}
            onChangeText={setBriefContactName}
            placeholder="Name at base"
            placeholderTextColor={colors.textFaint}
            style={styles.nameInput}
            maxLength={80}
          />
          <Text style={styles.fieldLabel}>Emergency contact phone</Text>
          <TextInput
            value={briefContactPhone}
            onChangeText={setBriefContactPhone}
            placeholder="Phone number"
            placeholderTextColor={colors.textFaint}
            style={styles.nameInput}
            keyboardType="phone-pad"
            maxLength={40}
          />
          <Pressable
            accessibilityRole="button"
            onPress={onSaveBrief}
            disabled={briefBusy}
            style={({ pressed }) => [
              styles.button,
              briefBusy && styles.buttonDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.buttonText}>{briefBusy ? 'Saving…' : 'Save trip brief'}</Text>
          </Pressable>
        </View>
        </>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{onTrip ? 'This trip' : 'Today’s track'}</Text>
          <Text style={styles.rowSub}>
            {onTrip
              ? 'From your track on this device. Elevation uses GPS altitude when available — expect several metres of noise.'
              : 'Recorded on this phone while you walk. Starting a trip shares your position with a party — this track is just yours until then.'}
          </Text>
          <View style={styles.statsGrid}>
            <Stat label="Time" value={formatDuration(tripStats.durationMs)} />
            <Stat label="Distance" value={formatTripDistance(tripStats.distanceWalkedM)} />
            <Stat label="Ascent" value={formatElevation(tripStats.elevationGainM)} />
            <Stat label="Descent" value={formatElevation(tripStats.elevationLossM)} />
            <Stat
              label="Low / high"
              value={
                tripStats.minAltitudeM != null && tripStats.maxAltitudeM != null
                  ? `${Math.round(tripStats.minAltitudeM)}–${Math.round(tripStats.maxAltitudeM)} m`
                  : '—'
              }
            />
            <Stat
              label="Avg pace"
              value={
                tripStats.avgSpeedKmh != null ? `${tripStats.avgSpeedKmh.toFixed(1)} km/h` : '—'
              }
            />
          </View>
          {tripStats.furthestBuddyName != null && tripStats.furthestBuddyM != null ? (
            <Row
              label="Furthest buddy"
              value={`${tripStats.furthestBuddyName} · ${formatTripDistance(tripStats.furthestBuddyM)}`}
              tone="ok"
            />
          ) : null}
          <Text style={styles.rowSub}>
            {tripStats.pingCount} track points
            {selfPos?.altitude != null ? ` · now ${Math.round(selfPos.altitude)} m` : ''}
          </Text>
          <Text style={styles.rowSub}>
            Your path is recorded automatically while location sharing is on. Export it as GPX for
            Strava, Outdooractive, or a map app.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void onExportTrack()}
            disabled={tripStats.pingCount < 2}
            style={({ pressed }) => [
              styles.button,
              tripStats.pingCount < 2 && styles.buttonDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.buttonText}>Export my track (GPX)</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onSaveLiveTrackToMyTrips}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Save a snapshot to History</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          {onTrip ? (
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
          ) : null}
          <View style={styles.switchRow}>
            <View style={styles.switchBody}>
              <Text style={styles.rowTitle}>Expedition mode</Text>
              <Text style={styles.rowSub}>
                Low-power GPS (~every 2–3 minutes). Good for long days — buddies see you less often.
              </Text>
            </View>
            <Switch
              value={expedition}
              onValueChange={(v) => {
                if (v) {
                  showDialog(
                    'Expedition mode',
                    'Slows GPS to save battery. Following a GPX route temporarily uses higher accuracy again.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Turn on', onPress: () => void setExpeditionMode(true) },
                    ]
                  );
                  return;
                }
                void setExpeditionMode(false);
              }}
              trackColor={{ true: colors.accent, false: colors.line }}
              thumbColor="#fff"
            />
          </View>
        </View>

        {onTrip ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Friends &amp; family</Text>
          <Text style={styles.rowSub}>
            A read-only link showing party positions and SOS status. No app needed — and it never
            shows chat or the invite code.
          </Text>

          {!isOwner ? (
            <Text style={styles.rowSub}>Only the trip owner can create watch links.</Text>
          ) : (
            <>
              {watchLinks.map((link) => (
                <View key={link.id} style={styles.watchBlock}>
                  <Text style={styles.link} numberOfLines={2}>
                    {watchViewerUrl(link.code)}
                  </Text>
                  <View style={styles.switchRow}>
                    <Text style={styles.rowTitle}>Notify them if I raise an SOS</Text>
                    <Switch
                      value={link.notifyOnSos}
                      onValueChange={(v) => void onToggleNotify(link, v)}
                      trackColor={{ true: colors.accent, false: colors.line }}
                      thumbColor="#fff"
                    />
                  </View>
                  <Text style={styles.rowSub}>
                    Push to watch holders needs a contact channel later; the preference is stored
                    now.
                  </Text>
                  <View style={styles.watchActions}>
                    <Pressable onPress={() => void onShare(link)} accessibilityRole="button">
                      <Text style={styles.linkAction}>Share</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void onRevoke(link)}
                      accessibilityRole="button"
                      disabled={watchBusy}
                    >
                      <Text style={styles.destructive}>Revoke</Text>
                    </Pressable>
                  </View>
                </View>
              ))}

              <Pressable
                accessibilityRole="button"
                disabled={watchBusy}
                onPress={() => void onCreateWatch()}
                style={({ pressed }) => [styles.button, pressed && styles.pressed]}
              >
                {watchBusy ? (
                  <ActivityIndicator color={colors.text} />
                ) : (
                  <Text style={styles.buttonText}>
                    {watchLinks.length ? 'Create another watch link' : 'Create watch link'}
                  </Text>
                )}
              </Pressable>
              {watchError ? <Text style={styles.error}>{watchError}</Text> : null}
            </>
          )}
        </View>
        ) : null}

        {onTrip ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Trip</Text>
          <Text style={styles.rowSub}>
            Ending archives this walk to Completed trips on this phone, then you leave the live
            party.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onStartNewTrip}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>End trip &amp; start new</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onLeave}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>End trip</Text>
          </Pressable>
        </View>
        ) : null}
        </>
        ) : null}

        {section === 'plans' ? (
        <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Planned trips</Text>
          {upcomingPlans.length === 0 ? (
            <Text style={styles.rowSub}>
              Set the day, the meeting place and the route ahead of time, then start it with one
              tap when you get there.
            </Text>
          ) : (
            upcomingPlans.map((plan) => {
              const route = plannedTrips.find((r) => r.id === plan.routeId);
              return (
                <Pressable
                  key={plan.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open plan ${plan.name}`}
                  onPress={() => router.push({ pathname: '/trip-plan', params: { id: plan.id } })}
                  style={({ pressed }) => [styles.planRow, pressed && styles.pressed]}
                >
                  <View style={styles.savedTripBody}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {plan.name || 'Walk'}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {[formatPlanWhen(plan.startAt, Date.now()), route ? routeSummaryLine(route) : 'No route']
                        .join(' · ')}
                    </Text>
                  </View>
                  <Text style={styles.linkAction}>Open</Text>
                </Pressable>
              );
            })
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/trip-plan')}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Plan a trip</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Routes</Text>
          <Text style={styles.rowSub}>
            Routes saved on this phone.{' '}
            {onTrip
              ? 'Using one puts it on everyone’s map.'
              : 'Walk one on your own, or add it to a planned trip.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/plan')}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Plan a route</Text>
          </Pressable>
          {plannedTrips.length === 0 ? (
            <Text style={styles.rowSub}>
              No routes yet. Plan one, or import a GPX file below.
            </Text>
          ) : (
            plannedTrips.map((trip) => (
              <View key={trip.id} style={styles.savedTripBlock}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${trip.name}`}
                  onPress={() => setRenameTrip(trip)}
                  style={styles.savedTripBody}
                >
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {trip.name}
                  </Text>
                  <Text style={styles.rowSub}>
                    {formatTripDistance(trip.distanceM)}
                    {trip.elevationGainM != null && trip.elevationGainM > 0
                      ? ` · ↑ ${Math.round(trip.elevationGainM)} m`
                      : ''}
                    {trip.elevationLossM != null && trip.elevationLossM > 0
                      ? ` · ↓ ${Math.round(trip.elevationLossM)} m`
                      : ''}
                    {` · ${trip.coordinates.length} pts`}
                  </Text>
                </Pressable>
                <View style={styles.savedTripActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Walk ${trip.name}`}
                    onPress={() => onWalkSavedTrip(trip)}
                    style={({ pressed }) => [styles.routeWalk, pressed && styles.pressed]}
                  >
                    <Text style={styles.routeWalkText}>
                      {onTrip ? 'Use on this trip' : 'Walk it'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`More options for ${trip.name}`}
                    onPress={() => onRouteMore(trip)}
                    style={({ pressed }) => [styles.routeMore, pressed && styles.pressed]}
                  >
                    <Text style={styles.linkAction}>More</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Import a route (GPX file)</Text>
          <Text style={styles.rowSub}>
            Import a planned route or past track. Save to Planned routes, share with the party, or
            both — nothing is shared until you pick.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void onImportGpx()}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Import GPX</Text>
          </Pressable>
          {gpxCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                clearGpxTracks();
                setGpxCount(getState().gpxTracks.length);
              }}
            >
              <Text style={styles.destructive}>
                Clear my overlay{gpxCount === 1 ? '' : 's'} ({gpxCount})
              </Text>
            </Pressable>
          ) : null}
        </View>
        </>
        ) : null}

        {section === 'people' ? (
        <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Hiking buddies</Text>
          <Text style={styles.rowSub}>
            People from live trips, with distance and ascent from walks you finished together.
            Demo characters are not saved.
          </Text>
          {contacts.length === 0 ? (
            <Text style={styles.rowSub}>Nobody saved yet — they appear after a live trip.</Text>
          ) : (
            contacts.slice(0, 4).map((c) => (
              <Pressable
                key={c.id}
                accessibilityRole="button"
                onPress={() => router.push('/contacts')}
                style={styles.contactRow}
              >
                <View style={styles.switchBody}>
                  <Text style={styles.rowTitle}>{c.displayName}</Text>
                  <Text style={styles.rowSub}>{contactStatsLine(c)}</Text>
                </View>
              </Pressable>
            ))
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/contacts')}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>
              {contacts.length > 0 ? 'Open contacts' : 'Add contacts'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>History</Text>
          <Text style={styles.rowSub}>
            Walks you have ended — time, distance and ascent stay on this phone. Ending a live trip
            adds one here automatically.
          </Text>
          {completedTrips.length === 0 ? (
            <Text style={styles.rowSub}>No completed walks yet. End a trip to archive it.</Text>
          ) : (
            completedTrips.map((trip) => (
              <View key={trip.id} style={styles.savedTripBlock}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Stats for ${trip.name}`}
                  onPress={() => showCompletedTripStats(trip)}
                  style={styles.savedTripBody}
                >
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {trip.name}
                  </Text>
                  <Text style={styles.rowSub}>{completedTripSubtitle(trip)}</Text>
                </Pressable>
                <View style={styles.statsGrid}>
                  <Stat
                    label="Time"
                    value={trip.durationMs != null ? formatDuration(trip.durationMs) : '—'}
                  />
                  <Stat label="Distance" value={formatTripDistance(trip.distanceM)} />
                  <Stat label="Ascent" value={formatElevation(trip.elevationGainM ?? null)} />
                </View>
                <View style={styles.savedTripActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => showCompletedTripStats(trip)}
                    style={({ pressed }) => [styles.savedTripAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.linkAction}>Stats</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRenameTrip(trip)}
                    style={({ pressed }) => [styles.savedTripAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.linkAction}>Rename</Text>
                  </Pressable>
                  {trip.coordinates.length >= 2 ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => onExportSavedTrip(trip)}
                        style={({ pressed }) => [styles.savedTripAction, pressed && styles.pressed]}
                      >
                        <Text style={styles.linkAction}>Export</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => onAddSavedTripToParty(trip)}
                        style={({ pressed }) => [styles.savedTripAction, pressed && styles.pressed]}
                      >
                        <Text style={styles.linkAction}>Add</Text>
                      </Pressable>
                    </>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onRemoveSavedTrip(trip)}
                    hitSlop={8}
                  >
                    <Text style={styles.destructive}>Remove</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>
        </>
        ) : null}
      </ScrollView>
    </>
  );
}

function completedTripSubtitle(trip: SavedTrip): string {
  const when = new Date(trip.savedAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  const bits = [
    trip.partyName && trip.partyName !== trip.name ? trip.partyName : null,
    when,
    trip.memberCount != null && trip.memberCount > 0
      ? `${trip.memberCount} ${trip.memberCount === 1 ? 'person' : 'people'}`
      : null,
  ].filter(Boolean);
  return bits.join(' · ');
}

function showCompletedTripStats(trip: SavedTrip): void {
  const lines = [
    trip.partyName ? `Party: ${trip.partyName}` : null,
    trip.durationMs != null ? `Time: ${formatDuration(trip.durationMs)}` : null,
    `Distance: ${formatTripDistance(trip.distanceM)}`,
    trip.elevationGainM != null || trip.elevationLossM != null
      ? `Ascent / descent: ${formatElevation(trip.elevationGainM ?? null)} / ${formatElevation(trip.elevationLossM ?? null)}`
      : null,
    trip.minAltitudeM != null && trip.maxAltitudeM != null
      ? `Altitude: ${Math.round(trip.minAltitudeM)}–${Math.round(trip.maxAltitudeM)} m`
      : null,
    trip.avgSpeedKmh != null ? `Average pace: ${trip.avgSpeedKmh.toFixed(1)} km/h` : null,
    trip.furthestBuddyName != null && trip.furthestBuddyM != null
      ? `Furthest buddy: ${trip.furthestBuddyName} · ${formatTripDistance(trip.furthestBuddyM)}`
      : null,
    trip.pingCount != null ? `${trip.pingCount} track points` : null,
    new Date(trip.savedAt).toLocaleString(),
  ].filter(Boolean);
  showDialog(trip.name, lines.join('\n'));
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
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
  segments: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
  },
  segmentOn: { backgroundColor: colors.accentSoft },
  segmentText: { color: colors.textSoft, ...type.label, textAlign: 'center' },
  segmentTextOn: { color: colors.text, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  cardTitle: { color: colors.text, ...type.heading },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  statCell: {
    width: '31%',
    flexGrow: 1,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    alignItems: 'center',
    gap: 2,
  },
  statValue: { color: colors.text, ...type.heading, textAlign: 'center' },
  statLabel: { color: colors.textFaint, ...type.caption, textAlign: 'center' },
  nameInput: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    minHeight: 48,
    color: colors.text,
    ...type.body,
    includeFontPadding: false,
  },
  fieldLabel: { color: colors.textSoft, ...type.caption },
  briefNotes: { minHeight: 72, textAlignVertical: 'top' as const },
  briefTimeRow: { flexDirection: 'row', gap: space.md },
  briefTimeCol: { flex: 1, gap: space.xs },
  inviteCode: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: 4,
    textAlign: 'center',
    paddingVertical: space.sm,
  },
  inviteActions: { flexDirection: 'row', gap: space.sm },
  inviteActionBtn: { flex: 1 },
  qrWrap: { alignItems: 'center', paddingVertical: space.md },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  savedTripBlock: {
    gap: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  savedTripBody: { flex: 1, gap: 2 },
  savedTripActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  savedTripAction: { paddingVertical: space.xs },
  addContactRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  contactInput: {
    flex: 1,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    minHeight: 48,
    color: colors.text,
    ...type.body,
    includeFontPadding: false,
  },
  addContactBtn: { paddingHorizontal: space.lg, minHeight: 40 },
  buttonDisabled: { opacity: 0.4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.lg },
  switchBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, ...type.body, flex: 1 },
  rowSub: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { color: colors.textSoft, ...type.label },
  rowValue: { color: colors.ok, ...type.label },
  rowValueWarn: { color: colors.warn },
  link: { color: colors.accent, ...type.caption, lineHeight: 18 },
  watchBlock: {
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  watchActions: { flexDirection: 'row', gap: space.lg },
  linkAction: { color: colors.accent, ...type.label },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  routeWalk: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  routeWalkText: { color: colors.text, ...type.label, fontWeight: '700' },
  routeMore: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: space.md,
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
  buttonText: { color: colors.text, ...type.label },
  pressed: { opacity: 0.7 },
  destructive: { color: colors.danger, ...type.label },
  error: { color: colors.danger, ...type.caption },
});
