import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';

import { AlertsPanel } from '@/components/AlertsPanel';
import { useParty } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { getBackgroundPermissionStatus } from '@/lib/backgroundLocation';
import { getBarometerAvailable, probeBarometer } from '@/lib/barometer';
import { initials, errorMessage } from '@/lib/format';
import {
  getExpeditionMode,
  getQuietChat,
  loadPreferences,
  setExpeditionMode,
  setQuietChat,
  subscribePreferences,
} from '@/lib/preferences';
import { hasSupabaseConfig } from '@/lib/supabase';
import { deleteMyData, isLiveParty, resetDemo, updateMyProfile } from '@/lib/store';
import { describeSync, getLastServerOkAt, subscribeSyncHealth } from '@/lib/syncHealth';
import { colors, radius, space, type } from '@/lib/theme';
import { showDialog } from '@/lib/dialog';

function backgroundLabel(status: string | null): { value: string; tone: 'ok' | 'warn' } {
  if (status == null) return { value: 'Checking…', tone: 'ok' };
  if (status === 'web') return { value: 'Not on web', tone: 'warn' };
  if (status === 'granted') return { value: 'Always — granted', tone: 'ok' };
  if (status === 'denied') return { value: 'Denied', tone: 'warn' };
  return { value: 'When in use only', tone: 'warn' };
}

export default function ProfileScreen() {
  const router = useRouter();
  const { party, self, isOnline, queuedWrites } = useParty();
  const lastServerOkAt = useSyncExternalStore(subscribeSyncHealth, getLastServerOkAt, getLastServerOkAt);
  // The demo party has a pretend signal switch; a live trip reports real contact.
  const sync = hasSupabaseConfig()
    ? describeSync({ live: isLiveParty(), queued: queuedWrites, lastOkAt: lastServerOkAt, now: Date.now() })
    : { text: isOnline ? 'Up to date (demo)' : `${queuedWrites} waiting (demo)`, ok: isOnline };
  const { selfIsStale } = usePartyPositions();
  const [barometer, setBarometer] = useState<boolean | null>(getBarometerAvailable());
  const [bgStatus, setBgStatus] = useState<string | null>(null);
  const [quiet, setQuiet] = useState(getQuietChat);
  const [expedition, setExpedition] = useState(getExpeditionMode);
  const [editName, setEditName] = useState(self?.displayName ?? '');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(self?.avatarUrl ?? null);
  const [avatarMime, setAvatarMime] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  const live = hasSupabaseConfig();

  useEffect(() => {
    setEditName(self?.displayName ?? '');
    if (!avatarPreview?.startsWith('file:') && !avatarPreview?.startsWith('content:')) {
      setAvatarPreview(self?.avatarUrl ?? null);
    }
  }, [self?.displayName, self?.avatarUrl]);

  useEffect(() => {
    void probeBarometer().then(setBarometer);
    void getBackgroundPermissionStatus().then(setBgStatus);
    void loadPreferences().then(() => {
      setQuiet(getQuietChat());
      setExpedition(getExpeditionMode());
    });
    return subscribePreferences(() => {
      setQuiet(getQuietChat());
      setExpedition(getExpeditionMode());
    });
  }, []);

  const onToggleExpedition = (value: boolean) => {
    if (value) {
      showDialog(
        'Expedition mode',
        'Slows GPS to about every 2–3 minutes with lower accuracy to save battery. Buddies will see you update less often. Following a GPX route temporarily uses higher accuracy again.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Turn on', onPress: () => void setExpeditionMode(true) },
        ]
      );
      return;
    }
    void setExpeditionMode(false);
  };

  const onPickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showDialog('Photos', 'Allow photo access to set a map icon.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    let uri = asset.uri;
    // Android content:// often fails Storage upload — copy into app cache first.
    try {
      const { materializeLocalImageUri } = await import('@/lib/imageUpload');
      uri = await materializeLocalImageUri(uri);
    } catch {
      // keep picker uri
    }
    setAvatarPreview(uri);
    setAvatarMime(asset.mimeType ?? 'image/jpeg');
  };

  const onSaveProfile = async () => {
    setProfileBusy(true);
    try {
      const pickedLocal =
        avatarPreview &&
        (avatarPreview.startsWith('file:') ||
          avatarPreview.startsWith('content:') ||
          avatarPreview.startsWith('blob:') ||
          avatarPreview.startsWith('ph://'));
      const saved = await updateMyProfile({
        displayName: editName,
        localAvatarUri: pickedLocal ? avatarPreview : null,
        localAvatarMime: pickedLocal ? avatarMime : null,
      });
      if (saved.avatarUrl) setAvatarPreview(saved.avatarUrl);
      setEditName(saved.displayName);
      showDialog('Saved', 'Name and map icon updated — check the map pin.');
    } catch (e) {
      showDialog('Profile', errorMessage(e, 'Could not save profile'));
    } finally {
      setProfileBusy(false);
    }
  };

  const onDeleteData = () => {
    showDialog(
      'Delete my data?',
      'Removes your memberships, positions, location history and messages. Cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteMyData()
              .then(() => router.replace('/onboarding'))
              .catch((e) =>
                showDialog('Delete failed', e instanceof Error ? e.message : 'Try again')
              );
          },
        },
      ]
    );
  };

  const barometerLabel =
    barometer == null ? 'Checking…' : barometer ? 'Present' : 'Not available';
  const barometerTone: 'ok' | 'warn' = barometer ? 'ok' : 'warn';
  const bg = backgroundLabel(bgStatus);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your profile</Text>
        <Text style={styles.rowSub}>Name and photo show on the map for your party.</Text>
        <View style={styles.profileRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change profile photo"
            onPress={() => void onPickAvatar()}
            style={styles.avatarBtn}
          >
            {avatarPreview ? (
              <Image source={{ uri: avatarPreview }} style={styles.avatarImage} />
            ) : (
              <Text style={styles.avatarInitials}>{initials(editName || 'You')}</Text>
            )}
          </Pressable>
          <View style={styles.profileFields}>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              placeholder="Display name"
              placeholderTextColor={colors.textFaint}
              maxLength={40}
              style={styles.nameInput}
            />
            <Pressable onPress={() => void onPickAvatar()}>
              <Text style={styles.linkText}>
                {avatarPreview ? 'Change photo' : 'Add photo for map pin'}
              </Text>
            </Pressable>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => void onSaveProfile()}
          disabled={profileBusy || !editName.trim()}
          style={({ pressed }) => [
            styles.button,
            (profileBusy || !editName.trim()) && styles.buttonDisabled,
            pressed && styles.pressed,
          ]}
        >
          {profileBusy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Save profile</Text>
          )}
        </Pressable>
        <Text style={styles.sub}>
          {party.name} · {self?.role === 'owner' ? 'Trip owner' : 'Member'}
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchBody}>
            <Text style={styles.rowTitle}>Quiet chat on map</Text>
            <Text style={styles.rowSub}>
              Hides chat toasts on the map. SOS and system alerts still show.
            </Text>
          </View>
          <Switch
            value={quiet}
            onValueChange={(v) => void setQuietChat(v)}
            trackColor={{ true: colors.accent, false: colors.line }}
            thumbColor="#fff"
          />
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchBody}>
            <Text style={styles.rowTitle}>Expedition mode</Text>
            <Text style={styles.rowSub}>
              Low power for long days — GPS about every 2–3 minutes. You still share with the
              party; just less often.
            </Text>
          </View>
          <Switch
            value={expedition}
            onValueChange={onToggleExpedition}
            trackColor={{ true: colors.accent, false: colors.line }}
            thumbColor="#fff"
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Hiking buddies</Text>
        <Text style={styles.rowSub}>
          People from your trips, with distance and ascent from walks you finished together.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/contacts')}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>Open contacts</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Device</Text>
        <Row
          label="GPS profile"
          value={expedition ? 'Expedition (low power)' : 'Normal'}
          tone={expedition ? 'warn' : 'ok'}
        />
        <Row label="Background location" value={bg.value} tone={bg.tone} />
        <Row
          label="Barometer"
          value={barometerLabel}
          tone={barometer == null ? 'ok' : barometerTone}
        />
        <Row label="Sync" value={sync.text} tone={sync.ok ? 'ok' : 'warn'} />
        <Row
          label="Your last fix"
          value={selfIsStale ? 'Stale' : 'Current'}
          tone={selfIsStale ? 'warn' : 'ok'}
        />
      </View>

      <AlertsPanel />

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your data</Text>
        <Text style={styles.rowSub}>
          Deletes your memberships, positions, location history and messages. Cannot be undone.
        </Text>
        <Pressable accessibilityRole="button" onPress={onDeleteData}>
          <Text style={styles.destructive}>Delete my data</Text>
        </Pressable>
      </View>

      <View style={styles.demoCard}>
        <Text style={styles.demoTitle}>Demo controls</Text>
        <Text style={styles.demoBody}>
          {live
            ? 'Supabase is connected. Reset leaves any trip and returns this phone to the idle map — it does not start a demo party.'
            : 'No Supabase keys. Reset returns to the idle map. Start a trip to load the Scafell fixture demo.'}
        </Text>
        <Pressable
          onPress={resetDemo}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>Leave trip / reset</Text>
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
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatarBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: { width: 72, height: 72 },
  avatarInitials: { color: colors.text, ...type.heading },
  profileFields: { flex: 1, gap: space.sm },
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
  linkText: { color: colors.accent, ...type.label },
  sub: { color: colors.textSoft, ...type.label },
  buttonDisabled: { opacity: 0.4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.lg },
  switchBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, ...type.body, flex: 1 },
  rowSub: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { color: colors.textSoft, ...type.label },
  rowValue: { color: colors.ok, ...type.label },
  rowValueWarn: { color: colors.warn },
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
