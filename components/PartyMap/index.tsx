import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Text as SvgText } from 'react-native-svg';

import { formatDistance, toLocalPlane } from '@/lib/bearing';
import { memberIndex } from '@/lib/mockData';
import { colors, markerColors, pinColor, radius, space, type } from '@/lib/theme';
import { initials } from '@/lib/format';
import type { Buddy, MapMarker, Position } from '@/types/party';

/**
 * Stands in for Mapbox until a token exists.
 *
 * This is not a fake map — it is a relative-position view centred on you, with
 * true bearings and metric range rings. Everything a tile layer would add is
 * terrain context; everything the product actually computes (distance, bearing,
 * heading, staleness) is real and rendered from the same functions the Mapbox
 * version will use. Swapping in <MapboxGL.MapView> replaces the backdrop and the
 * projection, not the logic above it.
 */

const RING_STEPS_M = [100, 250, 500, 1000, 2000, 5000];
const PIN_R = 13;

type Props = {
  self: Position | null;
  buddies: Buddy[];
  markers: MapMarker[];
  size: number;
};

export function PartyMap({ self, buddies, markers, size }: Props) {
  const centre = size / 2;
  const usable = Math.max(20, centre - 26);

  const plot = useMemo(() => {
    if (!self) return null;

    const buddyOffsets = buddies.map((b) =>
      b.position ? toLocalPlane(self, b.position) : null
    );

    /**
     * Scale to the furthest *buddy*, not the furthest marker.
     *
     * A camp pin two kilometres back down the valley would otherwise set the
     * scale and squash the whole party into the middle — the people are the
     * point of this view, and out-of-range markers are handled by clamping them
     * to the rim below.
     */
    const furthestBuddy = Math.max(
      150,
      ...buddyOffsets.map((o) => (o ? Math.hypot(o.east, o.north) : 0))
    );
    const outer = furthestBuddy * 1.15;
    const metresToPx = usable / outer;

    const project = (o: { east: number; north: number }) => {
      const dist = Math.hypot(o.east, o.north);
      const clamped = dist > outer;
      // Beyond the edge, keep the true bearing and pin it to the rim.
      const scale = clamped ? (usable * 0.97) / dist : metresToPx;
      return { x: centre + o.east * scale, y: centre - o.north * scale, clamped };
    };

    return {
      outer,
      // Only label rings with room to breathe — inner ones stack illegibly.
      rings: RING_STEPS_M.filter((r) => r <= outer && r / outer > 0.18),
      points: buddies.map((b, i) => ({
        buddy: b,
        ...(buddyOffsets[i] ? project(buddyOffsets[i]!) : { x: centre, y: centre, clamped: false }),
        visible: buddyOffsets[i] != null,
      })),
      marks: markers.map((m) => ({ marker: m, ...project(toLocalPlane(self, m)) })),
    };
  }, [self, buddies, markers, centre, usable]);

  if (!self || !plot) {
    return (
      <View style={[styles.empty, { width: size, height: size }]}>
        <Text style={styles.emptyText}>Waiting for your first fix…</Text>
      </View>
    );
  }

  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        {/* Range rings. Labels ride the north-east diagonal so they spread out
            radially instead of stacking in a column above the centre. */}
        {plot.rings.map((r) => {
          const rpx = (r / plot.outer) * usable;
          const diag = Math.SQRT1_2;
          return (
            <G key={r}>
              <Circle cx={centre} cy={centre} r={rpx} stroke={colors.line} strokeWidth={1} fill="none" />
              <SvgText
                x={centre + rpx * diag + 4}
                y={centre - rpx * diag - 2}
                fill={colors.textFaint}
                fontSize={9}
              >
                {formatDistance(r)}
              </SvgText>
            </G>
          );
        })}

        <Line
          x1={centre}
          y1={centre - usable}
          x2={centre}
          y2={centre + usable}
          stroke={colors.line}
          strokeWidth={1}
          strokeDasharray="2 6"
        />
        <Line
          x1={centre - usable}
          y1={centre}
          x2={centre + usable}
          y2={centre}
          stroke={colors.line}
          strokeWidth={1}
          strokeDasharray="2 6"
        />
        <SvgText
          x={centre}
          y={centre - usable - 8}
          fill={colors.textSoft}
          fontSize={11}
          fontWeight="700"
          textAnchor="middle"
        >
          N
        </SvgText>

        {/* Hazard / water / camp / viewpoint. Hollow when clamped to the rim,
            so "over there somewhere" never reads as an exact position. */}
        {plot.marks.map(({ marker, x, y, clamped }) => {
          const d = clamped ? 5 : 6;
          return (
            <Polygon
              key={marker.id}
              points={`${x},${y - d} ${x + d},${y} ${x},${y + d} ${x - d},${y}`}
              fill={clamped ? 'none' : markerColors[marker.type]}
              stroke={markerColors[marker.type]}
              strokeWidth={clamped ? 1.5 : 0}
              opacity={0.9}
            />
          );
        })}

        {plot.points.map(({ buddy, x, y, visible }) => {
          if (!visible) return null;
          const colour = pinColor(memberIndex(buddy.membership.userId));
          return (
            <G key={buddy.membership.userId} opacity={buddy.isStale ? 0.45 : 1}>
              {buddy.position?.heading != null && !buddy.isStale ? (
                <Path
                  d={`M ${x} ${y - 21} l 4.5 7.5 l -9 0 Z`}
                  fill={colour}
                  transform={`rotate(${buddy.position.heading} ${x} ${y})`}
                />
              ) : null}
              {/* Ground-coloured stroke keeps overlapping pins readable as separate people. */}
              <Circle cx={x} cy={y} r={PIN_R} fill={colour} stroke={colors.ground} strokeWidth={2} />
              <SvgText
                x={x}
                y={y + 4}
                fill="#0B0F14"
                fontSize={11}
                fontWeight="700"
                textAnchor="middle"
              >
                {initials(buddy.membership.displayName)}
              </SvgText>
            </G>
          );
        })}

        {/* You, always centred */}
        <G>
          {self.heading != null ? (
            <Path
              d={`M ${centre} ${centre - 23} l 5 8 l -10 0 Z`}
              fill={colors.text}
              transform={`rotate(${self.heading} ${centre} ${centre})`}
            />
          ) : null}
          <Circle cx={centre} cy={centre} r={16} stroke={colors.text} strokeWidth={1.5} fill="none" opacity={0.35} />
          <Circle cx={centre} cy={centre} r={8} fill={colors.text} stroke={colors.ground} strokeWidth={2} />
        </G>
      </Svg>
    </View>
  );
}

export function MapLegend({ nearbyCount }: { nearbyCount: number }) {
  return (
    <View style={styles.legend}>
      <Text style={styles.legendText}>
        {nearbyCount === 0
          ? 'Nobody within 500m'
          : `${nearbyCount} ${nearbyCount === 1 ? 'buddy' : 'buddies'} within 500m`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
  },
  emptyText: { color: colors.textFaint, ...type.body },
  legend: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    alignSelf: 'center',
  },
  legendText: { color: colors.text, ...type.label },
});
