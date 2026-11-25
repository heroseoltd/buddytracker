import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Magnetometer } from 'expo-sensors';
import * as Location from 'expo-location';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import { compassPoint, formatDistance } from '@/lib/bearing';
import { describeAltitudeDelta } from '@/lib/altitude';
import { relativeAge } from '@/lib/format';
import { fuseHeading, lerpAngleDeg } from '@/lib/heading';
import { colors, radius, space, type } from '@/lib/theme';
import type { Buddy } from '@/types/party';

/**
 * The buddy detail dial: which way, how far, how much higher.
 *
 * Default: needle = bearing to buddy on a fixed N-up dial.
 * Lock mode: dial rotates with the device magnetometer so "up" is the way
 * you're facing — walk toward the needle to close the gap.
 */
export function CompassCard({
  buddy,
  size = 240,
  lockMode = false,
  deviceHeading = null,
}: {
  buddy: Buddy;
  size?: number;
  lockMode?: boolean;
  deviceHeading?: number | null;
}) {
  const c = size / 2;
  const r = c - 18;
  const bearing = buddy.bearingDeg;
  const dialRotation =
    lockMode && deviceHeading != null && bearing != null ? bearing - deviceHeading : bearing ?? 0;
  const showNeedle = bearing != null;

  return (
    <View style={styles.wrap}>
      <Svg width={size} height={size}>
        <Circle cx={c} cy={c} r={r} stroke={colors.line} strokeWidth={1.5} fill={colors.surface} />
        <Circle cx={c} cy={c} r={r * 0.62} stroke={colors.line} strokeWidth={1} fill="none" />

        <G transform={lockMode ? `rotate(${-(deviceHeading ?? 0)} ${c} ${c})` : undefined}>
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
        </G>

        {showNeedle ? (
          <G transform={`rotate(${lockMode ? dialRotation : bearing} ${c} ${c})`}>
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
            : lockMode
              ? deviceHeading == null
                ? 'Waiting for compass…'
                : 'Point device — needle up means walk that way'
              : `${compassPoint(bearing)} · ${Math.round(bearing)}°`}
        </Text>
        <Text style={styles.altitude}>
          {describeAltitudeDelta({
            deltaM: buddy.altitudeDeltaM,
            confidence: buddy.altitudeConfidence,
          })}
        </Text>
        {buddy.altitudeConfidence === 'gps' ? (
          <Text style={styles.caveat}>GPS altitude — rounded, and easily 10–30m out</Text>
        ) : null}
        <Text style={[styles.age, buddy.isStale && styles.ageStale]}>
          Updated {relativeAge(buddy.ageMs)}
        </Text>
      </View>
    </View>
  );
}

export function useDeviceHeading(
  enabled: boolean,
  gps?: { heading: number | null; speed: number | null } | null,
  opts?: { preferCompass?: boolean }
): number | null {
  const [compass, setCompass] = useState<number | null>(null);
  const smoothed = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      setCompass(null);
      smoothed.current = null;
      return;
    }
    let cancelled = false;
    let locSub: { remove: () => void } | null = null;
    let magSub: { remove: () => void } | null = null;

    const apply = (next: number) => {
      const prev = smoothed.current;
      const blended = prev == null ? next : lerpAngleDeg(prev, next, 0.28);
      smoothed.current = blended;
      setCompass(blended);
    };

    void (async () => {
      try {
        const watchHeading = (
          Location as typeof Location & {
            watchHeadingAsync?: (
              cb: (h: { trueHeading: number; magHeading: number }) => void
            ) => Promise<{ remove: () => void }>;
          }
        ).watchHeadingAsync;
        if (typeof watchHeading === 'function') {
          locSub = await watchHeading((h) => {
            if (cancelled) return;
            const trueH = h.trueHeading;
            const mag = h.magHeading;
            const deg =
              trueH != null && trueH >= 0 ? trueH : mag != null && mag >= 0 ? mag : null;
            if (deg != null) apply(deg);
          });
          return;
        }
      } catch {
        // Fall through to magnetometer.
      }

      try {
        const available = await Magnetometer.isAvailableAsync();
        if (!available || cancelled) return;
        Magnetometer.setUpdateInterval(120);
        magSub = Magnetometer.addListener(({ x, y }) => {
          let angle = (Math.atan2(y, x) * 180) / Math.PI;
          angle = 90 - angle;
          if (angle < 0) angle += 360;
          apply(angle % 360);
        });
      } catch {
        // No compass on this device.
      }
    })();

    return () => {
      cancelled = true;
      locSub?.remove();
      magSub?.remove();
    };
  }, [enabled]);

  if (!enabled) return null;
  return fuseHeading(
    {
      compassDeg: compass,
      gpsHeadingDeg: gps?.heading ?? null,
      speedMps: gps?.speed ?? null,
    },
    { preferCompass: opts?.preferCompass === true }
  );
}

export function StalenessBadge({ ageMs, isStale }: { ageMs: number | null; isStale: boolean }) {
  return (
    <Text style={[styles.age, isStale && styles.ageStale]}>Updated {relativeAge(ageMs)}</Text>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: space.lg },
  readout: { alignItems: 'center', gap: space.xs },
  distance: { color: colors.text, fontSize: 40, fontWeight: '700', letterSpacing: -1 },
  direction: { color: colors.textSoft, ...type.heading, textAlign: 'center', paddingHorizontal: space.lg },
  altitude: { color: colors.text, ...type.body, marginTop: space.sm },
  caveat: { color: colors.textFaint, ...type.caption, textAlign: 'center' },
  age: { color: colors.textFaint, ...type.caption, marginTop: space.sm },
  ageStale: { color: colors.warn },
});
