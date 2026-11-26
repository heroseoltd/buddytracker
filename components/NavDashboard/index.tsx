import { useState } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { ElevationChart } from '@/components/ElevationChart';
import type { ElevationProfilePoint } from '@/lib/gpx';
import { formatElevation, formatNavClock, formatTripDistance } from '@/lib/tripSummary';
import { colors } from '@/lib/theme';
import { styles } from './styles';

type Props = {
  elapsedMs: number;
  distanceM: number;
  elevationGainM: number | null;
  currentAltitudeM?: number | null;
  remainingLabel?: string | null;
  remainingDistanceLabel?: string | null;
  remainingAscentLabel?: string | null;
  currentSpeedMps?: number | null;
  paused: boolean;
  expanded: boolean;
  planned: ElevationProfilePoint[];
  recorded: ElevationProfilePoint[];
  cursorDistM?: number | null;
  onTogglePause: () => void;
  onToggleExpanded: () => void;
  onStop: () => void;
};

function formatKmh(mps: number | null | undefined): string {
  if (mps == null || !Number.isFinite(mps) || mps < 0) return '—';
  return `${(mps * 3.6).toFixed(1)} km/h`;
}

function avgKmh(distanceM: number, elapsedMs: number): string {
  if (elapsedMs < 8_000 || distanceM < 8) return '—';
  const hours = elapsedMs / 3_600_000;
  return `${(distanceM / 1000 / hours).toFixed(1)} km/h`;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue} numberOfLines={1}>
        {value}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function PauseButton({
  paused,
  onTogglePause,
}: {
  paused: boolean;
  onTogglePause: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={paused ? 'Resume recording' : 'Pause recording'}
      onPress={onTogglePause}
      style={({ pressed }) => [
        styles.pause,
        paused && styles.pauseResume,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={paused ? 'play' : 'pause'} size={14} color={colors.ground} />
    </Pressable>
  );
}

export function NavDashboard({
  elapsedMs,
  distanceM,
  elevationGainM,
  currentAltitudeM,
  remainingLabel,
  remainingDistanceLabel,
  remainingAscentLabel,
  currentSpeedMps = null,
  paused,
  expanded,
  planned,
  recorded,
  cursorDistM = null,
  onTogglePause,
  onToggleExpanded,
}: Props) {
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const remaining =
    remainingDistanceLabel ?? remainingLabel ?? (remainingAscentLabel ? '' : '—');
  const speed = formatKmh(currentSpeedMps);
  const clock = formatNavClock(elapsedMs);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const w = e.nativeEvent.layoutMeasurement.width;
    if (w <= 0) return;
    setPage(Math.round(e.nativeEvent.contentOffset.x / w));
  };

  if (!expanded) {
    const summary = [speed, remaining || null, clock].filter(Boolean).join('  ·  ');
    return (
      <View style={styles.card}>
        <View style={styles.collapsed}>
          <PauseButton paused={paused} onTogglePause={onTogglePause} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Expand nav stats"
            onPress={onToggleExpanded}
            style={styles.collapsedMain}
          >
            <Text style={styles.collapsedText} numberOfLines={1}>
              {paused ? `Paused  ·  ${summary}` : summary}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Expand nav stats"
            onPress={onToggleExpanded}
            hitSlop={8}
            style={({ pressed }) => [styles.chevron, pressed && styles.pressed]}
          >
            <Ionicons name="chevron-down" size={20} color={colors.textSoft} />
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View
      style={styles.card}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onScroll}
          onScrollEndDrag={onScroll}
        >
          <View style={[styles.page, { width }]}>
            <Stat value={speed} label="Current" />
            <Ionicons name="speedometer-outline" size={16} color={colors.textFaint} />
            <Stat value={avgKmh(distanceM, elapsedMs)} label="Average" />
          </View>
          <View style={[styles.page, { width }]}>
            <Stat value={clock} label="Time" />
            <View style={styles.pageRule} />
            <Stat value={formatTripDistance(distanceM)} label="Distance" />
          </View>
          <View style={[styles.page, { width }]}>
            <Stat value={remaining || '—'} label="Remaining" />
            <View style={styles.pageRule} />
            <Stat value={formatElevation(elevationGainM)} label="Elev. gain" />
          </View>
          <View style={[styles.chartPage, { width }]}>
            <ElevationChart
              planned={planned}
              recorded={recorded}
              width={Math.max(120, width - 24)}
              height={52}
              detailed
              cursorDistM={cursorDistM}
            />
            {currentAltitudeM != null && Number.isFinite(currentAltitudeM) ? (
              <Text style={styles.nowElev} numberOfLines={1}>
                Now {Math.round(currentAltitudeM)} m
                {remainingAscentLabel ? ` · ${remainingAscentLabel}` : ''}
              </Text>
            ) : remainingAscentLabel ? (
              <Text style={styles.nowElev} numberOfLines={1}>
                {remainingAscentLabel}
              </Text>
            ) : null}
          </View>
        </ScrollView>
      ) : (
        <View style={styles.page}>
          <Stat value={speed} label="Current" />
          <Stat value={avgKmh(distanceM, elapsedMs)} label="Average" />
        </View>
      )}

      <View style={styles.footer}>
        <PauseButton paused={paused} onTogglePause={onTogglePause} />
        <View style={styles.dots}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.dot, page === i && styles.dotOn]} />
          ))}
        </View>
        <View style={styles.footerRight}>
          {paused ? <Text style={styles.pausedHint}>Paused</Text> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Collapse nav stats"
            onPress={onToggleExpanded}
            hitSlop={8}
            style={({ pressed }) => [styles.chevron, pressed && styles.pressed]}
          >
            <Ionicons name="chevron-up" size={20} color={colors.textSoft} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
