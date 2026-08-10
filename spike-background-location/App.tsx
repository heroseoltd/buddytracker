import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  AppStateStatus,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { analyse, GAP_THRESHOLD_MS, Summary } from './src/analysis';
import { NOTE_PRESETS } from './src/config';
import { logEvent, readFixes, resetLog } from './src/db';
import { exportLog } from './src/export';
import { clockTime, duration, metres, percentPerHour } from './src/format';
import {
  getBatteryOptimizationEnabled,
  isTracking,
  logRuntimeStart,
  startTracking,
  stopTracking,
} from './src/tracking';

const REFRESH_MS = 5000;

export default function App() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tracking, setTracking] = useState(false);
  const [batteryOptimization, setBatteryOptimization] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const appState = useRef(AppState.currentState);

  const refresh = useCallback(async () => {
    const [fixes, running] = await Promise.all([readFixes(), isTracking()]);
    setSummary(analyse(fixes));
    setTracking(running);
  }, []);

  useEffect(() => {
    logRuntimeStart();
    getBatteryOptimizationEnabled().then(setBatteryOptimization);
    refresh();

    const interval = setInterval(refresh, REFRESH_MS);

    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      logEvent('app_state', `${appState.current} -> ${next}`);
      appState.current = next;
      if (next === 'active') refresh();
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [refresh]);

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const onStart = () =>
    withBusy(async () => {
      const result = await startTracking();
      if (!result.ok) Alert.alert('Cannot start tracking', result.reason);
    });

  const onStop = () => withBusy(stopTracking);

  const onExport = () =>
    withBusy(async () => {
      await exportLog();
    });

  const onReset = () =>
    Alert.alert('Reset log?', 'Deletes every recorded fix and event. Export first if this walk matters.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset',
        style: 'destructive',
        onPress: () => withBusy(async () => { await resetLog(); }),
      },
    ]);

  const gapStatus = gapVerdict(summary?.maxGapMs ?? 0);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Background location spike</Text>
        <Text style={styles.subtitle}>
          Phase 0 · {Platform.OS} · expo-location
        </Text>

        <View style={[styles.pill, tracking ? styles.pillOn : styles.pillOff]}>
          <Text style={styles.pillText}>{tracking ? 'TRACKING' : 'STOPPED'}</Text>
        </View>

        <View style={[styles.headline, { borderColor: gapStatus.color }]}>
          <Text style={styles.headlineLabel}>Longest gap between fixes</Text>
          <Text style={[styles.headlineValue, { color: gapStatus.color }]}>
            {duration(summary?.maxGapMs ?? null)}
          </Text>
          <Text style={styles.headlineNote}>{gapStatus.note}</Text>
        </View>

        <View style={styles.grid}>
          <Stat label="Fixes" value={summary ? String(summary.fixCount) : '—'} />
          <Stat label="Fixes while backgrounded" value={summary ? String(summary.backgroundFixCount) : '—'} />
          <Stat label="Test span" value={duration(summary?.spanMs ?? null)} />
          <Stat label="Median interval" value={duration(summary?.medianIntervalMs ?? null)} />
          <Stat
            label="Runtime restarts"
            value={summary ? String(summary.runtimeRestarts) : '—'}
            hint="App was killed and revived by the OS"
          />
          <Stat
            label="Max delivery lag"
            value={duration(summary?.maxDeliveryLagMs ?? null)}
            hint="OS batching, not a tracking gap"
          />
          <Stat label="Median accuracy" value={metres(summary?.medianAccuracyM ?? null)} />
          <Stat
            label="Battery drain"
            value={percentPerHour(summary?.batteryDrainPerHour ?? null)}
            hint={summary?.batteryInvalidReason ?? undefined}
          />
        </View>

        <Text style={styles.timestamps}>
          First fix {clockTime(summary?.firstFixAt ?? null)} · last fix {clockTime(summary?.lastFixAt ?? null)}
        </Text>

        {batteryOptimization === true ? (
          <View style={styles.warning}>
            <Text style={styles.warningText}>
              Android battery optimisation is ON for this app. Expect kills. Run the walk once with it on
              (that is the real-world default) and once with it off, and record which is which.
            </Text>
          </View>
        ) : null}

        {summary && summary.mockedFixCount > 0 ? (
          <View style={styles.warning}>
            <Text style={styles.warningText}>
              {summary.mockedFixCount} mocked location(s) recorded. This run is not valid evidence.
            </Text>
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>Gaps over {duration(GAP_THRESHOLD_MS)}</Text>
        {summary && summary.longGaps.length > 0 ? (
          summary.longGaps.map((gap) => (
            <View key={`${gap.startedAt}-${gap.endedAt}`} style={styles.gapRow}>
              <Text style={styles.gapDuration}>{duration(gap.durationMs)}</Text>
              <Text style={styles.gapDetail}>
                {clockTime(gap.startedAt)} → {clockTime(gap.endedAt)}
                {gap.acrossRestart ? ' · recovered after app was killed' : ''}
                {gap.resumedInState ? ` · resumed in ${gap.resumedInState}` : ''}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.empty}>None.</Text>
        )}

        <Text style={styles.sectionTitle}>Mark what you just did</Text>
        <View style={styles.noteRow}>
          {NOTE_PRESETS.map((note) => (
            <Pressable
              key={note}
              style={styles.noteButton}
              onPress={() => {
                logEvent('note', note);
                refresh();
              }}>
              <Text style={styles.noteText}>{note}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.actions}>
          <Button label={tracking ? 'Stop tracking' : 'Start tracking'} onPress={tracking ? onStop : onStart} primary />
          <Button label="Export log" onPress={onExport} />
          <Button label="Reset log" onPress={onReset} destructive />
        </View>

        {busy ? <ActivityIndicator style={styles.spinner} color="#7d8590" /> : null}

        <Text style={styles.footer}>
          Throwaway instrument for the Phase 0 go/no-go. Delete this directory once the decision is
          recorded. See TEST-PROTOCOL.md for what to actually do with it.
        </Text>
      </ScrollView>
    </View>
  );
}

function gapVerdict(maxGapMs: number): { color: string; note: string } {
  if (maxGapMs === 0) return { color: '#7d8590', note: 'No data yet.' };
  if (maxGapMs < 5 * 60 * 1000) {
    return { color: '#3fb950', note: 'Continuous enough for live buddy positions.' };
  }
  if (maxGapMs < 15 * 60 * 1000) {
    return { color: '#d29922', note: 'Usable for a breadcrumb trail, too coarse for "where is Jamie right now".' };
  }
  return { color: '#f85149', note: 'Tracking is being suspended. Investigate before trusting this build.' };
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
      {hint ? <Text style={styles.statHint}>{hint}</Text> : null}
    </View>
  );
}

function Button({
  label,
  onPress,
  primary,
  destructive,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  destructive?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.buttonPrimary,
        destructive && styles.buttonDestructive,
        pressed && styles.buttonPressed,
      ]}>
      <Text style={[styles.buttonText, primary && styles.buttonTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0d1117' },
  content: { padding: 20, paddingTop: 64, paddingBottom: 48 },
  title: { color: '#e6edf3', fontSize: 24, fontWeight: '700' },
  subtitle: { color: '#7d8590', fontSize: 13, marginTop: 4 },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, marginTop: 16 },
  pillOn: { backgroundColor: '#1f6feb' },
  pillOff: { backgroundColor: '#30363d' },
  pillText: { color: '#fff', fontSize: 12, fontWeight: '700', letterSpacing: 0.8 },
  headline: { marginTop: 20, padding: 18, borderRadius: 12, borderWidth: 1, backgroundColor: '#161b22' },
  headlineLabel: { color: '#7d8590', fontSize: 13 },
  headlineValue: { fontSize: 44, fontWeight: '800', marginTop: 4 },
  headlineNote: { color: '#7d8590', fontSize: 12, marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 16, marginHorizontal: -6 },
  stat: { width: '50%', paddingHorizontal: 6, marginBottom: 14 },
  statLabel: { color: '#7d8590', fontSize: 12 },
  statValue: { color: '#e6edf3', fontSize: 20, fontWeight: '600', marginTop: 2 },
  statHint: { color: '#6e7681', fontSize: 10, marginTop: 2 },
  timestamps: { color: '#6e7681', fontSize: 12, marginTop: 2 },
  warning: { marginTop: 14, padding: 12, borderRadius: 8, backgroundColor: '#2d2416', borderWidth: 1, borderColor: '#9e6a03' },
  warningText: { color: '#e3b341', fontSize: 12, lineHeight: 17 },
  sectionTitle: { color: '#e6edf3', fontSize: 15, fontWeight: '700', marginTop: 26, marginBottom: 8 },
  gapRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#21262d' },
  gapDuration: { color: '#f85149', fontSize: 15, fontWeight: '600' },
  gapDetail: { color: '#7d8590', fontSize: 12, marginTop: 2 },
  empty: { color: '#3fb950', fontSize: 13 },
  noteRow: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  noteButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    backgroundColor: '#161b22',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    margin: 4,
  },
  noteText: { color: '#e6edf3', fontSize: 12 },
  actions: { marginTop: 26 },
  button: {
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: '#21262d',
    borderWidth: 1,
    borderColor: '#30363d',
    marginBottom: 10,
  },
  buttonPrimary: { backgroundColor: '#1f6feb', borderColor: '#1f6feb' },
  buttonDestructive: { borderColor: '#6e2b28' },
  buttonPressed: { opacity: 0.7 },
  buttonText: { color: '#e6edf3', fontSize: 15, fontWeight: '600' },
  buttonTextPrimary: { color: '#fff' },
  spinner: { marginTop: 8 },
  footer: { color: '#6e7681', fontSize: 11, lineHeight: 16, marginTop: 24 },
});
