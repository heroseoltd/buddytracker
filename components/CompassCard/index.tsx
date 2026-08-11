import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import { compassPoint, formatDistance } from '@/lib/bearing';
import { describeAltitudeDelta } from '@/lib/altitude';
import { relativeAge } from '@/lib/format';
import { colors, radius, space, type } from '@/lib/theme';
import type { Buddy } from '@/types/party';

/**
 * The buddy detail dial: which way, how far, how much higher.
 *
 * The needle points along the *bearing to them*, not to magnetic north — the
 * question this screen answers is "which way do I walk", so the card orients to
 * that directly rather than making the reader do the subtraction.
 */
export function CompassCard({ buddy, size = 240 }: { buddy: Buddy; size?: number }) {
  const c = size / 2;
  const r = c - 18;
  const bearing = buddy.bearingDeg;

  return (
    <View style={styles.wrap}>
      <Svg width={size} height={size}>
        <Circle cx={c} cy={c} r={r} stroke={colors.line} strokeWidth={1.5} fill={colors.surface} />
        <Circle cx={c} cy={c} r={r * 0.62} stroke={colors.line} strokeWidth={1} fill="none" />

        {(['N', 'E', 'S', 'W'] as const).map((label, i) => {
          const angle = (i * 90 * Math.PI) / 180;
          return (
            <SvgText
              key={label}
              x={c + Math.sin(angle) * (r - 9)}
              y={c - Math.cos(angle) * (r - 9) + 4}
              fill={label === 'N' ? colors.textSoft : colors.textFaint}
              fontSize={11}
              fontWeight={label === 'N' ? '700' : '500'}
              textAnchor="middle"
            >
              {label}
            </SvgText>
          );
        })}

        {bearing != null ? (
          <G transform={`rotate(${bearing} ${c} ${c})`}>
            {/* Shaft from the pivot, so it reads as a needle rather than a
                loose arrowhead drifting near the rim. */}
            <Line
              x1={c}
              y1={c}
              x2={c}
              y2={c - r + 30}
              stroke={buddy.isStale ? colors.textFaint : colors.accent}
              strokeWidth={3}
              strokeLinecap="round"
            />
            <Path
              d={`M ${c} ${c - r + 16} l 9 20 l -9 -6 l -9 6 Z`}
              fill={buddy.isStale ? colors.textFaint : colors.accent}
            />
          </G>
        ) : null}

        <Circle cx={c} cy={c} r={4} fill={colors.textSoft} />
      </Svg>

      <View style={styles.readout}>
        <Text style={styles.distance}>{formatDistance(buddy.distanceM)}</Text>
        <Text style={styles.direction}>
          {bearing == null
            ? 'Direction unknown'
            : `${compassPoint(bearing)} · ${Math.round(bearing)}°`}
        </Text>
        <Text style={styles.altitude}>
          {describeAltitudeDelta({
            deltaM: buddy.altitudeDeltaM,
            confidence: buddy.altitudeConfidence,
          })}
        </Text>
        {buddy.altitudeConfidence === 'gps' ? (
          <Text style={styles.caveat}>
            GPS altitude — rounded, and easily 10–30m out
          </Text>
        ) : null}
        <Text style={[styles.age, buddy.isStale && styles.ageStale]}>
          Updated {relativeAge(buddy.ageMs)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: space.lg },
  readout: { alignItems: 'center', gap: space.xs },
  distance: { color: colors.text, fontSize: 40, fontWeight: '700', letterSpacing: -1 },
  direction: { color: colors.textSoft, ...type.heading },
  altitude: { color: colors.text, ...type.body, marginTop: space.sm },
  caveat: { color: colors.textFaint, ...type.caption, textAlign: 'center' },
  age: { color: colors.textFaint, ...type.label, marginTop: space.sm },
  ageStale: { color: colors.warn },
});

export function StalenessBadge({ ageMs }: { ageMs: number | null }) {
  return (
    <View style={badgeStyles.badge}>
      <Text style={badgeStyles.text}>{relativeAge(ageMs)}</Text>
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  badge: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  text: { color: colors.warn, ...type.caption },
});
