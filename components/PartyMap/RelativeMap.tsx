import { useMemo } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Text as SvgText } from 'react-native-svg';

import { formatDistance, fromLocalPlane, toLocalPlane } from '@/lib/bearing';
import { memberIndex } from '@/lib/mockData';
import { colors, markerColors, pinColor, radius, type } from '@/lib/theme';
import { initials } from '@/lib/format';
import type { Buddy, CommunityMarker, MapMarker, Position } from '@/types/party';
import type { TrailLine } from '@/lib/trails';
import type { GpxTrack } from '@/lib/gpx';

/**
 * Relative-position stand-in used when no Mapbox token is configured.
 * Bearings, distances, heading and staleness are the same maths the tiled map uses.
 */

const RING_STEPS_M = [100, 250, 500, 1000, 2000, 5000];
const PIN_R = 13;

export type PartyMapProps = {
  self: Position | null;
  buddies: Buddy[];
  markers: MapMarker[];
  /** App-wide community pins near the user. */
  communityMarkers?: CommunityMarker[];
  trails?: TrailLine[];
  gpxTracks?: GpxTrack[];
  /** Highlight this GPX while following it. */
  activeGpxTrackId?: string | null;
  /** In-progress plan-route polyline ([lng, lat]). */
  draftRoute?: [number, number][];
  /**
   * The stops the planner route was built from ([lng, lat]). When given, the
   * map draws one numbered pin per stop instead of a dot per line vertex, and
   * selectedDraftIndex / onPressDraftWaypoint refer to stops.
   */
  draftStops?: [number, number][];
  /**
   * A stop pin was dragged to a new place. Only stops (draftStops) can be
   * dragged. Ignored by the SVG stand-in.
   */
  onMoveDraftStop?: (index: number, lat: number, lng: number) => void;
  /** Highlighted draft waypoint (or stop) index while editing. */
  selectedDraftIndex?: number | null;
  /** Tap a draft waypoint marker. */
  onPressDraftWaypoint?: (index: number) => void;
  /** Your map pin image / label. */
  selfAvatarUrl?: string | null;
  selfDisplayName?: string | null;
  /** Tap empty map — lat/lng of the press. */
  onPressMap?: (lat: number, lng: number) => void;
  /** Tap a buddy pin — opens their detail screen. */
  onPressBuddy?: (userId: string) => void;
  /** Tap a map marker (hazard / water / …). */
  onPressMarker?: (marker: MapMarker) => void;
  onPressCommunityMarker?: (marker: CommunityMarker) => void;
  /** Fly the camera to this member (from Buddies list / detail). */
  focusUserId?: string | null;
  /** Changes on every locate tap so the same buddy can be re-focused. */
  focusNonce?: string | null;
  /** Fly the camera to a lat/lng (e.g. active rally). Wins over focusUserId. */
  focusCoord?: { lat: number; lng: number } | null;
  /** Highlight this member's pin during an active SOS. */
  sosUserId?: string | null;
  /**
   * Freeze auto party-fit / buddy-follow so the user can pan while planning.
   * Still does a one-time initial fit when the map first has a self position.
   */
  lockCamera?: boolean;
  /** Keep the camera on you (navigate mode). Disabled when the user pans. */
  followSelf?: boolean;
  /**
   * Camera yaw while followSelf (degrees from north). The blue puck still
   * uses `self.heading` so it can show where the phone is pointing.
   */
  followHeading?: number | null;
  onUserPan?: () => void;
  /** Mapbox basemap. Ignored by the SVG stand-in. */
  basemap?: 'outdoors' | 'satellite' | 'hybrid';
  /** Pitch + DEM terrain. Ignored by the SVG stand-in. */
  terrain3d?: boolean;
  /** OSM footpaths / tracks overlay. Ignored by the SVG stand-in. */
  showPaths?: boolean;
  /** Contours + forest cover overlay. Ignored by the SVG stand-in. */
  showTopo?: boolean;
  /**
   * Snap route-planning taps onto the path drawn on the map (dashed
   * footpaths, tracks). Ignored by the SVG stand-in.
   */
  snapDraftTaps?: boolean;
  /**
   * Move the camera to a place the user picked (search result, "my location").
   * Unlike focusCoord this works while lockCamera is on, and only fires when
   * `nonce` changes. Ignored by the SVG stand-in.
   */
  flyTo?: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  /**
   * `self` is only a camera centre, not a real position: do not draw the
   * "you" pin. Used when planning without a GPS fix.
   */
  hideSelf?: boolean;
  /** Required for the SVG stand-in. Ignored by the tiled Mapbox view. */
  size?: number;
  style?: StyleProp<ViewStyle>;
};

export function RelativeMap({
  self,
  buddies,
  markers,
  communityMarkers = [],
  trails = [],
  gpxTracks = [],
  activeGpxTrackId = null,
  draftRoute = [],
  selectedDraftIndex = null,
  onPressDraftWaypoint,
  onPressBuddy,
  onPressMarker,
  onPressCommunityMarker,
  onPressMap,
  selfAvatarUrl,
  selfDisplayName,
  sosUserId = null,
  size = 320,
}: PartyMapProps) {
  const centre = size / 2;
  const usable = Math.max(20, centre - 26);

  const plot = useMemo(() => {
    if (!self) return null;

    const buddyOffsets = buddies.map((b) =>
      b.position ? toLocalPlane(self, b.position) : null
    );

    const furthestBuddy = Math.max(
      150,
      ...buddyOffsets.map((o) => (o ? Math.hypot(o.east, o.north) : 0))
    );
    const outer = furthestBuddy * 1.15;
    const metresToPx = usable / outer;

    const project = (o: { east: number; north: number }) => {
      const dist = Math.hypot(o.east, o.north);
      const clamped = dist > outer;
      const scale = clamped ? (usable * 0.97) / dist : metresToPx;
      return { x: centre + o.east * scale, y: centre - o.north * scale, clamped };
    };

    const trailPaths = trails.map((trail) => {
      const pts = trail.coordinates.map(([lng, lat]) =>
        project(toLocalPlane(self, { lat, lng }))
      );
      if (pts.length < 2) return null;
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      return { id: trail.id, colour: trail.isSelf ? colors.trailSelf : trail.colour, d, isSelf: trail.isSelf };
    });

    const gpxPaths = gpxTracks.map((track) => {
      const pts = track.coordinates.map(([lng, lat]) =>
        project(toLocalPlane(self, { lat, lng }))
      );
      if (pts.length < 2) return null;
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      return { id: track.id, d, active: activeGpxTrackId === track.id };
    });

    let draftPath: string | null = null;
    const draftPts = draftRoute.map(([lng, lat]) => project(toLocalPlane(self, { lat, lng })));
    if (draftPts.length >= 2) {
      draftPath = draftPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    }

    return {
      outer,
      rings: RING_STEPS_M.filter((r) => r <= outer && r / outer > 0.18),
      points: buddies.map((b, i) => ({
        buddy: b,
        ...(buddyOffsets[i] ? project(buddyOffsets[i]!) : { x: centre, y: centre, clamped: false }),
        visible: buddyOffsets[i] != null,
      })),
      marks: markers.map((m) => ({ marker: m, ...project(toLocalPlane(self, m)) })),
      communityMarks: communityMarkers.map((m) => ({
        marker: m,
        ...project(toLocalPlane(self, m)),
      })),
      trailPaths: trailPaths.filter((t): t is NonNullable<typeof t> => t != null),
      gpxPaths: gpxPaths.filter((t): t is NonNullable<typeof t> => t != null),
      draftPath,
      draftPts,
    };
  }, [
    self,
    buddies,
    markers,
    communityMarkers,
    trails,
    gpxTracks,
    activeGpxTrackId,
    draftRoute,
    centre,
    usable,
  ]);

  if (!self || !plot) {
    return (
      <View style={[styles.empty, { width: size, height: size }]}>
        <Text style={styles.emptyText}>Waiting for your first fix…</Text>
      </View>
    );
  }

  const handleMapPress = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    if (!onPressMap) return;
    const { locationX, locationY } = evt.nativeEvent;
    const east = ((locationX - centre) / usable) * plot.outer;
    const north = ((centre - locationY) / usable) * plot.outer;
    const point = fromLocalPlane(self, east, north);
    onPressMap(point.lat, point.lng);
  };

  return (
    <Pressable style={{ width: size, height: size }} onPress={handleMapPress}>
      <Svg width={size} height={size} pointerEvents="box-none">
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

        {/* Breadcrumb trails under pins */}
        {plot.trailPaths.map((t) => (
          <Path
            key={`trail-${t.id}`}
            d={t.d}
            stroke={t.colour}
            strokeWidth={t.isSelf ? 3.5 : 2.5}
            strokeOpacity={0.92}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="4 4"
          />
        ))}

        {plot.gpxPaths.map((t) => (
          <Path
            key={`gpx-casing-${t.id}`}
            d={t.d}
            stroke={colors.routeCasing}
            strokeWidth={t.active ? 6 : 5}
            strokeOpacity={0.9}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {plot.gpxPaths.map((t) => (
          <Path
            key={`gpx-${t.id}`}
            d={t.d}
            stroke={t.active ? colors.routeFollow : colors.routeIdle}
            strokeWidth={t.active ? 3.5 : 2.5}
            strokeOpacity={0.95}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {plot.draftPath ? (
          <>
            <Path
              d={plot.draftPath}
              stroke={colors.routeCasing}
              strokeWidth={5}
              strokeOpacity={0.9}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d={plot.draftPath}
              stroke={colors.route}
              strokeWidth={3}
              strokeOpacity={0.98}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="6 4"
            />
          </>
        ) : null}
        {plot.draftPts.map((p, i) => {
          const selected = selectedDraftIndex === i;
          return (
            <G key={`draft-pt-${i}`} onPress={() => onPressDraftWaypoint?.(i)}>
              {selected ? (
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={10}
                  fill="none"
                  stroke={colors.accent}
                  strokeWidth={2}
                />
              ) : null}
              <Circle
                cx={p.x}
                cy={p.y}
                r={selected ? 6 : 4}
                fill={selected ? colors.accent : colors.route}
                stroke={colors.routeCasing}
                strokeWidth={1.5}
              />
            </G>
          );
        })}

        {plot.marks
          .filter(({ marker }) => !marker.imageUrl)
          .map(({ marker, x, y, clamped }) => {
            const d = clamped ? 5 : 6;
            return (
              <G key={marker.id} onPress={() => onPressMarker?.(marker)}>
                <Polygon
                  points={`${x},${y - d} ${x + d},${y} ${x},${y + d} ${x - d},${y}`}
                  fill={clamped ? 'none' : markerColors[marker.type]}
                  stroke={markerColors[marker.type]}
                  strokeWidth={clamped ? 1.5 : 0}
                  opacity={0.9}
                />
              </G>
            );
          })}

        {plot.points.map(({ buddy, x, y, visible }) => {
          if (!visible) return null;
          const colour = pinColor(memberIndex(buddy.membership.userId));
          const inSos = sosUserId === buddy.membership.userId;
          return (
            <G
              key={buddy.membership.userId}
              opacity={buddy.isStale ? 0.45 : 1}
              onPress={() => onPressBuddy?.(buddy.membership.userId)}
            >
              {inSos ? (
                <Circle
                  cx={x}
                  cy={y}
                  r={PIN_R + 8}
                  fill="none"
                  stroke={colors.danger}
                  strokeWidth={3}
                  opacity={0.95}
                />
              ) : null}
              {buddy.position?.heading != null && !buddy.isStale ? (
                <Path
                  d={`M ${x} ${y - 21} l 4.5 7.5 l -9 0 Z`}
                  fill={colour}
                  transform={`rotate(${buddy.position.heading} ${x} ${y})`}
                />
              ) : null}
              <Circle
                cx={x}
                cy={y}
                r={PIN_R}
                fill={colour}
                stroke={inSos ? colors.danger : colors.ground}
                strokeWidth={inSos ? 3 : 2}
              />
              {!buddy.membership.avatarUrl ? (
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
              ) : null}
            </G>
          );
        })}

        <G>
          {self.heading != null ? (
            <Path
              d={`M ${centre} ${centre - 23} l 5 8 l -10 0 Z`}
              fill={colors.text}
              transform={`rotate(${self.heading} ${centre} ${centre})`}
            />
          ) : null}
          <Circle cx={centre} cy={centre} r={16} stroke={colors.text} strokeWidth={1.5} fill="none" opacity={0.35} />
          {selfAvatarUrl ? (
            <Circle cx={centre} cy={centre} r={10} fill={colors.surfaceRaised} stroke={colors.ground} strokeWidth={2} />
          ) : (
            <Circle cx={centre} cy={centre} r={8} fill={colors.text} stroke={colors.ground} strokeWidth={2} />
          )}
        </G>
      </Svg>
      {plot.points
        .filter(({ buddy, visible }) => visible && buddy.membership.avatarUrl)
        .map(({ buddy, x, y }) => (
          <Pressable
            key={`av-${buddy.membership.userId}`}
            onPress={() => onPressBuddy?.(buddy.membership.userId)}
            style={{
              position: 'absolute',
              left: x - PIN_R,
              top: y - PIN_R,
              width: PIN_R * 2,
              height: PIN_R * 2,
              borderRadius: PIN_R,
              overflow: 'hidden',
              borderWidth: 2,
              borderColor: colors.ground,
              opacity: buddy.isStale ? 0.45 : 1,
            }}
          >
            <Image
              source={{ uri: buddy.membership.avatarUrl! }}
              style={{ width: PIN_R * 2, height: PIN_R * 2 }}
            />
          </Pressable>
        ))}
      {selfAvatarUrl ? (
        <View
          style={{
            position: 'absolute',
            left: centre - 14,
            top: centre - 14,
            width: 28,
            height: 28,
            borderRadius: 14,
            overflow: 'hidden',
            borderWidth: 2,
            borderColor: colors.text,
            backgroundColor: colors.accent,
          }}
        >
          <Image
            source={{ uri: selfAvatarUrl }}
            style={{ width: 28, height: 28 }}
            resizeMode="cover"
            accessibilityLabel={selfDisplayName ?? 'You'}
          />
        </View>
      ) : null}
      {plot.marks
        .filter(({ marker }) => marker.imageUrl)
        .map(({ marker, x, y }) => (
          <Pressable
            key={`img-${marker.id}`}
            onPress={() => onPressMarker?.(marker)}
            style={{
              position: 'absolute',
              left: x - 11,
              top: y - 11,
              width: 22,
              height: 22,
              borderRadius: 6,
              overflow: 'hidden',
              borderWidth: 2,
              borderColor: colors.ground,
            }}
          >
            <Image source={{ uri: marker.imageUrl! }} style={{ width: 22, height: 22 }} />
          </Pressable>
        ))}
      {plot.communityMarks.map(({ marker, x, y }) => (
        <Pressable
          key={`c-${marker.id}`}
          onPress={() => onPressCommunityMarker?.(marker)}
          style={{
            position: 'absolute',
            left: x - 12,
            top: y - 12,
            width: 24,
            height: 24,
            borderRadius: 8,
            overflow: 'hidden',
            borderWidth: 2,
            borderColor: colors.accent,
            backgroundColor: markerColors[marker.type],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {marker.imageUrl ? (
            <Image source={{ uri: marker.imageUrl }} style={{ width: 24, height: 24 }} />
          ) : (
            <Text style={{ fontSize: 10, fontWeight: '700', color: '#0B0F14' }}>
              {marker.type === 'camp' ? '⛺' : marker.type === 'water' ? '💧' : '◎'}
            </Text>
          )}
        </Pressable>
      ))}
    </Pressable>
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
});
