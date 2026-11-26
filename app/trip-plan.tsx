/**
 * Plan a trip ahead of the day: when, where to meet, which route, when to be
 * back. Starting it creates the live trip with that name, brief and route.
 *
 * Params: ?id= edits a plan. ?routeId= starts a new plan around a saved route.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { APP_NAME } from '@/lib/brand';
import { showDialog } from '@/lib/dialog';
import { routeSummary, routeSummaryLine } from '@/lib/routeSummary';
import {
  getSavedTrips,
  loadSavedTrips,
  savedTripToTrack,
  subscribeSavedTrips,
} from '@/lib/savedTrips';
import { startTrip } from '@/lib/startTrip';
import { isOnTrip } from '@/lib/store';
import { colors, radius, space, type } from '@/lib/theme';
import {
  atTimeOnDay,
  dayOptions,
  formatHm,
  formatPlanWhen,
  newTripPlan,
  parseHm,
  planBrief,
  planShareText,
  startOfDay,
  type TripPlan,
} from '@/lib/tripPlanModel';
import {
  getTripPlan,
  getTripPlans,
  loadTripPlans,
  removeTripPlan,
  saveTripPlan,
  subscribeTripPlans,
} from '@/lib/tripPlans';
import { formatWalkTime } from '@/lib/walkTime';

function paramId(raw: string | string[] | undefined): string | null {
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (Array.isArray(raw) && raw[0]) return raw[0];
  return null;
}

export default function TripPlanScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; routeId?: string }>();
  const editId = paramId(params.id);
  const presetRouteId = paramId(params.routeId);

  const allPlans = useSyncExternalStore(subscribeTripPlans, getTripPlans, getTripPlans);
  const savedTrips = useSyncExternalStore(subscribeSavedTrips, getSavedTrips, getSavedTrips);
  const routes = useMemo(() => savedTrips.filter((t) => t.kind !== 'completed'), [savedTrips]);

  const now = useRef(Date.now()).current;
  const [draft, setDraft] = useState<TripPlan>(() =>
    newTripPlan(now, { routeId: presetRouteId, startAt: null })
  );
  const [day, setDay] = useState<number | null>(null);
  const [time, setTime] = useState('09:00');
  const [ready, setReady] = useState(false);
  const [starting, setStarting] = useState(false);
  const [exists, setExists] = useState(false);
  const days = useMemo(() => dayOptions(now, 14), [now]);

  useEffect(() => {
    navigation.setOptions({ title: editId ? 'Trip plan' : 'Plan a trip' });
  }, [navigation, editId]);

  // Load once: the plan being edited, and the saved routes it can use.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadTripPlans(), loadSavedTrips()]).then(() => {
      if (cancelled) return;
      const existing = editId ? getTripPlan(editId) : null;
      if (existing) {
        setDraft(existing);
        setExists(true);
        if (existing.startAt != null) {
          setDay(startOfDay(existing.startAt));
          setTime(formatHm(existing.startAt));
        }
      } else if (presetRouteId) {
        const route = getSavedTrips().find((t) => t.id === presetRouteId);
        if (route) setDraft((d) => ({ ...d, name: d.name || route.name }));
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [editId, presetRouteId]);

  // The planner hands a new route back by saving it onto the stored plan.
  useEffect(() => {
    const stored = allPlans.find((p) => p.id === draft.id);
    if (stored && stored.routeId !== draft.routeId) {
      setDraft((d) => ({ ...d, routeId: stored.routeId }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allPlans]);

  const route = routes.find((r) => r.id === draft.routeId) ?? null;
  const timeOk = parseHm(time) != null;
  const returnOk = draft.returnByHm.trim() === '' || parseHm(draft.returnByHm) != null;

  /** The draft with its date and time folded in. */
  const current = (): TripPlan => ({
    ...draft,
    name: draft.name.trim(),
    startAt: day != null ? atTimeOnDay(day, timeOk ? time : '09:00') : null,
  });

  const validate = (): string | null => {
    if (day != null && !timeOk) return 'Enter the meeting time as hours and minutes, for example 09:00.';
    if (!returnOk) return 'Enter the back-by time as hours and minutes, for example 16:30.';
    return null;
  };

  const persist = async (): Promise<TripPlan | null> => {
    const problem = validate();
    if (problem) {
      showDialog('Check the times', problem);
      return null;
    }
    const plan = current();
    const saved = await saveTripPlan({ ...plan, name: plan.name || 'Walk' });
    setDraft(saved);
    setExists(true);
    return saved;
  };

  const chooseRoute = () => {
    if (routes.length === 0) {
      void drawRoute();
      return;
    }
    showDialog('Which route?', undefined, [
      ...routes.slice(0, 12).map((r) => ({
        text: `${r.name} — ${routeSummaryLine(r)}`,
        onPress: () => setDraft((d) => ({ ...d, routeId: r.id, name: d.name || r.name })),
      })),
      { text: 'Draw a new route', onPress: () => void drawRoute() },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const drawRoute = async () => {
    // Save first, so the planner has a plan to attach the new route to.
    const saved = await persist();
    if (saved) router.push({ pathname: '/plan', params: { planId: saved.id } });
  };

  const save = async () => {
    const saved = await persist();
    if (saved) router.back();
  };

  const share = async () => {
    const saved = await persist();
    if (!saved) return;
    try {
      await Share.share({
        message: planShareText(saved, route ? routeSummary(route) : null, Date.now(), APP_NAME),
      });
    } catch (e) {
      console.warn('share plan failed', e);
    }
  };

  const reallyStart = async () => {
    const saved = await persist();
    if (!saved) return;
    setStarting(true);
    const result = await startTrip({
      name: saved.name,
      brief: planBrief(saved, Date.now()),
      route: route ? savedTripToTrack(route) : null,
    });
    setStarting(false);
    if (!result.ok) {
      showDialog('Could not start the trip', result.reason);
      return;
    }
    // The plan has become the live trip.
    await removeTripPlan(saved.id);
    router.dismissAll();
    router.replace({
      pathname: '/(tabs)/map',
      params: result.followName ? { follow: result.followName, t: String(Date.now()) } : {},
    });
    showDialog(
      'Trip started',
      result.warning ??
        'Your position is now shared with this trip. Invite the others so they can join.',
      [
        { text: 'Later', style: 'cancel' },
        { text: 'Invite people', onPress: () => router.push('/(tabs)/trip') },
      ]
    );
  };

  const start = () => {
    const onTrip = isOnTrip();
    showDialog(
      onTrip ? 'Leave your current trip and start this one?' : 'Start this trip now?',
      onTrip
        ? 'You are already on a trip. Starting this one leaves it.'
        : 'This creates the trip and starts sharing your position with the people who join.',
      [
        { text: 'Not yet', style: 'cancel' },
        { text: 'Start trip', onPress: () => void reallyStart() },
      ]
    );
  };

  const remove = () => {
    showDialog('Delete this plan?', 'The route stays in your saved routes.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void removeTripPlan(draft.id).then(() => router.back());
        },
      },
    ]);
  };

  if (!ready) {
    return (
      <View style={[styles.root, styles.centre]}>
        <ActivityIndicator color={colors.textSoft} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
        keyboardShouldPersistTaps="handled"
      >
        <Field label="What are you calling it?">
          <TextInput
            value={draft.name}
            onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
            placeholder="e.g. Scafell Pike with the gang"
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            style={styles.input}
          />
        </Field>

        <Field label="When?">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
            keyboardShouldPersistTaps="handled"
          >
            <Chip label="No date yet" selected={day == null} onPress={() => setDay(null)} />
            {days.map((d) => (
              <Chip key={d.day} label={d.label} selected={day === d.day} onPress={() => setDay(d.day)} />
            ))}
          </ScrollView>
          {day != null ? (
            <View style={styles.inline}>
              <Text style={styles.inlineLabel}>Meet at</Text>
              <TextInput
                accessibilityLabel="Meeting time"
                value={time}
                onChangeText={setTime}
                placeholder="09:00"
                placeholderTextColor={colors.textFaint}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                style={[styles.input, styles.timeInput, !timeOk && styles.inputBad]}
              />
              <Text style={styles.inlineNote}>
                {timeOk ? formatPlanWhen(atTimeOnDay(day, time), Date.now()) : 'e.g. 09:00'}
              </Text>
            </View>
          ) : null}
        </Field>

        <Field label="Where do you meet?">
          <TextInput
            value={draft.meetPlace}
            onChangeText={(meetPlace) => setDraft((d) => ({ ...d, meetPlace }))}
            placeholder="e.g. Wasdale Head car park"
            placeholderTextColor={colors.textFaint}
            maxLength={120}
            style={styles.input}
          />
        </Field>

        <Field label="Route">
          {route ? (
            <View style={styles.routeCard}>
              <Ionicons name="trail-sign-outline" size={22} color={colors.routeFollow} />
              <View style={styles.routeText}>
                <Text style={styles.routeName} numberOfLines={1}>
                  {route.name}
                </Text>
                <Text style={styles.routeMeta}>{routeSummaryLine(route)}</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={chooseRoute} hitSlop={8}>
                <Text style={styles.link}>Change</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.row}>
              {routes.length > 0 ? (
                <SecondaryButton label="Choose a saved route" icon="list-outline" onPress={chooseRoute} />
              ) : null}
              <SecondaryButton label="Draw a route" icon="create-outline" onPress={() => void drawRoute()} />
            </View>
          )}
          {route ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setDraft((d) => ({ ...d, routeId: null }))}
              hitSlop={8}
            >
              <Text style={styles.linkSoft}>Go without a route</Text>
            </Pressable>
          ) : (
            <Text style={styles.note}>Optional. With a route, everyone gets it on their map.</Text>
          )}
        </Field>

        <Field label="Back by">
          <View style={styles.inline}>
            <TextInput
              accessibilityLabel="Back by time"
              value={draft.returnByHm}
              onChangeText={(returnByHm) => setDraft((d) => ({ ...d, returnByHm }))}
              placeholder="16:30"
              placeholderTextColor={colors.textFaint}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              style={[styles.input, styles.timeInput, !returnOk && styles.inputBad]}
            />
            <Text style={styles.inlineNote}>
              {route && day != null && timeOk && draft.returnByHm.trim() === ''
                ? `Walking takes about ${formatWalkTime(routeSummary(route).minutes)} without stops.`
                : 'The group is warned if the trip is still running after this.'}
            </Text>
          </View>
        </Field>

        <Field label="Notes for the group">
          <TextInput
            value={draft.notes}
            onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))}
            placeholder="Kit, turn-back rules, parking, anything people should know"
            placeholderTextColor={colors.textFaint}
            multiline
            maxLength={400}
            style={[styles.input, styles.multiline]}
          />
        </Field>

        <Field label="Someone at home (optional)">
          <TextInput
            accessibilityLabel="Emergency contact name"
            value={draft.emergencyContactName}
            onChangeText={(emergencyContactName) => setDraft((d) => ({ ...d, emergencyContactName }))}
            placeholder="Name"
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            style={styles.input}
          />
          <TextInput
            accessibilityLabel="Emergency contact phone"
            value={draft.emergencyContactPhone}
            onChangeText={(emergencyContactPhone) => setDraft((d) => ({ ...d, emergencyContactPhone }))}
            placeholder="Phone number"
            placeholderTextColor={colors.textFaint}
            keyboardType="phone-pad"
            maxLength={40}
            style={styles.input}
          />
          <Text style={styles.note}>
            Shown to everyone on the trip. {APP_NAME} does not contact them or the emergency
            services for you.
          </Text>
        </Field>

        <Pressable
          accessibilityRole="button"
          onPress={() => void save()}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Save plan</Text>
        </Pressable>
        <View style={styles.row}>
          <SecondaryButton label="Share with the group" icon="share-outline" onPress={() => void share()} />
          <SecondaryButton
            label={starting ? 'Starting…' : 'Start this trip now'}
            icon="play-outline"
            onPress={start}
            disabled={starting}
          />
        </View>
        {exists ? (
          <Pressable accessibilityRole="button" onPress={remove} style={styles.deleteRow} hitSlop={8}>
            <Text style={styles.deleteText}>Delete this plan</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({
  label,
  icon,
  onPress,
  disabled,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
      <Text style={styles.secondaryText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  centre: { alignItems: 'center', justifyContent: 'center' },
  content: {
    padding: space.lg,
    gap: space.lg,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  field: { gap: space.sm },
  label: { color: colors.text, ...type.heading },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.surface,
    color: colors.text,
    ...type.body,
  },
  inputBad: { borderColor: colors.danger },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  timeInput: { width: 92, textAlign: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  inlineLabel: { color: colors.textSoft, ...type.body },
  inlineNote: { flex: 1, color: colors.textSoft, ...type.label },
  chips: { gap: space.sm, paddingRight: space.lg },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipSelected: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { color: colors.textSoft, ...type.label },
  chipTextSelected: { color: colors.text },
  routeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  routeText: { flex: 1 },
  routeName: { color: colors.text, ...type.heading },
  routeMeta: { color: colors.textSoft, ...type.label },
  link: { color: colors.accent, ...type.label },
  linkSoft: { color: colors.textSoft, ...type.label, textDecorationLine: 'underline' },
  note: { color: colors.textFaint, ...type.label },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  primary: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  primaryText: { color: '#fff', ...type.heading, fontWeight: '700' },
  secondary: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  secondaryText: { color: colors.text, ...type.label },
  deleteRow: { alignSelf: 'center', paddingVertical: space.sm },
  deleteText: { color: colors.danger, ...type.label },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
