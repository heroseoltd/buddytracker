import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { cueBanner, type GpxNavTargetKind, type NavCue, type TurnKind } from '@/lib/gpxNav';
import { space, type } from '@/lib/theme';

type Props = {
  trackName: string;
  offCourseM: number;
  onRoute: boolean;
  guidanceBearingDeg: number;
  deviceHeading: number | null;
  gpsAccuracyM?: number | null;
  targetKind?: GpxNavTargetKind;
  cue?: NavCue | null;
  wrongTurn?: boolean;
  waypointProgress?: string | null;
  elevationLabel?: string | null;
  remainingAscentLabel?: string | null;
  remainingDistanceLabel?: string | null;
  onStop: () => void;
  hideStop?: boolean;
  padTop?: number;
};

function turnIconName(
  kind: TurnKind | null,
  phase: NavCue['phase']
): keyof typeof Ionicons.glyphMap {
  if (phase === 'off_route' || phase === 'rejoin') return 'alert-circle';
  if (phase === 'start') return 'flag';
  if (phase === 'arrive') return 'flag';
  switch (kind) {
    case 'left':
    case 'sharp_left':
      return 'return-up-back';
    case 'slight_left':
      return 'arrow-undo';
    case 'right':
    case 'sharp_right':
      return 'return-up-forward';
    case 'slight_right':
      return 'arrow-redo';
    case 'uturn':
      return 'return-down-back';
    default:
      return 'arrow-up';
  }
}

/**
 * Komoot-style instruction bar: big turn glyph + "In 129 m" + next name.
 */
export function GpxNavHud({
  cue = null,
  wrongTurn = false,
  onRoute,
  targetKind = 'continue',
  waypointProgress = null,
  onStop,
  hideStop = false,
  padTop = 0,
}: Props) {
  const tone: 'ok' | 'warn' | 'danger' = wrongTurn
    ? 'danger'
    : onRoute
      ? 'ok'
      : targetKind === 'start'
        ? 'warn'
        : 'warn';
  const banner = cue
    ? cueBanner(cue)
    : { distanceLabel: onRoute ? 'On route' : 'Off route', actionLabel: '' };
  const icon = turnIconName(cue?.turnKind ?? null, cue?.phase ?? 'continue');

  return (
    <View
      style={[
        styles.bar,
        tone === 'ok' && styles.barOk,
        tone === 'warn' && styles.barWarn,
        tone === 'danger' && styles.barDanger,
        { paddingTop: padTop + space.md },
      ]}
    >
      <View style={styles.row}>
        <View style={styles.glyph} accessibilityLabel={banner.actionLabel || 'Continue'}>
          <Ionicons name={icon} size={48} color="#F5F7FA" />
        </View>
        <View style={styles.body}>
          <Text style={styles.distance} numberOfLines={1}>
            {banner.distanceLabel}
          </Text>
          {banner.actionLabel ? (
            <Text style={styles.action} numberOfLines={2}>
              {banner.actionLabel}
            </Text>
          ) : null}
          {waypointProgress ? (
            <Text style={styles.progress} numberOfLines={1}>
              {waypointProgress}
            </Text>
          ) : null}
        </View>
        {!hideStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop following route"
            onPress={onStop}
            hitSlop={10}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={26} color="#F5F7FA" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignSelf: 'stretch',
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  barOk: { backgroundColor: '#1B6B3C' },
  barWarn: { backgroundColor: '#8A5A12' },
  barDanger: { backgroundColor: '#8F2A2E' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  glyph: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: 2 },
  distance: {
    color: '#F5F7FA',
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    includeFontPadding: false,
  },
  action: {
    color: 'rgba(245,247,250,0.88)',
    ...type.heading,
    includeFontPadding: false,
  },
  progress: {
    color: 'rgba(245,247,250,0.72)',
    ...type.label,
    includeFontPadding: false,
  },
  close: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
