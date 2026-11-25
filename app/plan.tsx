/**
 * Solo route planner — no live party, camera stays free for sketching.
 * Saves into My trips for use on a later trip. Pass ?tripId= to edit one.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ElevationChart } from '@/components/ElevationChart';
import { NameTripModal } from '@/components/NameTripModal';
import { PartyMap } from '@/components/PartyMap';
import { MapLayersButton, Map3dButton } from '@/components/MapLayersButton';
import {
  formatRouteElevation,
  plannedElevationProfile,
  routeDistanceM,
  routeElevationStats,
  simplifyPolyline,
  trackFromCoordinates,
  type GpxTrack,
} from '@/lib/gpx';
import { lookupElevations } from '@/lib/elevationLookup';
import { promptSendRouteToGarmin } from '@/lib/exportGpx';
import {
  getLastKnownFixSync,
  loadLastKnownFix,
  saveLastKnownFix,
  type LastKnownFix,
} from '@/lib/lastKnownLocation';
import { hasMapboxToken } from '@/lib/mapbox';
import { matchWalkingRoute, placeSnappedWaypoint, SNAP_EDIT_EPSILON_M, SNAP_EDIT_MAX } from '@/lib/mapMatch';
import {
  closeLoopPlanSketch,
  doubleBackPlanSketch,
  isPlanLoopClosed,
  reversePlanSketch,
} from '@/lib/planShape';
import { useMapStyle } from '@/lib/mapStyle';
import {
  getPlanSnapToPaths,
  setPlanSnapToPaths,
  subscribePreferences,
} from '@/lib/preferences';
import {
  loadSavedTrips,
  saveTripFromTrack,
  updateSavedTrip,
} from '@/lib/savedTrips';
import { getState } from '@/lib/store';
import { formatTripDistance } from '@/lib/tripSummary';
import { polylineEndBearingDeg } from '@/lib/bearing';
import { colors, radius, space, type } from '@/lib/theme';
import type { Position } from '@/types/party';

function positionFromFix(fix: {
  lat: number;
  lng: number;
  altitude?: number | null;
  accuracy?: number | null;
  heading?: number | null;
  recordedAt?: number;
}): Position {
  return {
    partyId: 'plan',
    userId: 'planner',
    lat: fix.lat,
    lng: fix.lng,
    altitude: fix.altitude ?? null,
    altitudeSource: 'gps',
    pressureHpa: null,
    accuracy: fix.accuracy ?? null,
    heading: fix.heading ?? null,
    speed: null,
    batteryLevel: null,
    updatedAt: fix.recordedAt ?? Date.now(),
  };
}

/** Old hard-coded Scafell seed — ignore if still sitting in last-known storage. */
function isStaleDemoHill(lat: number, lng: number): boolean {
  return Math.abs(lat - 54.4542) < 0.08 && Math.abs(lng - -3.2119) < 0.08;
}

/** Prefer live party GPS, then last-known — never a hard-coded hill. */
function plannerSelfOrNull(): Position | null {
  const live = getState().positions[getState().selfId];
  if (live && Number.isFinite(live.lat) && Number.isFinite(live.lng)) {
    if (!isStaleDemoHill(live.lat, live.lng)) return live;
  }
  const cached = getLastKnownFixSync();
  if (cached && !isStaleDemoHill(cached.lat, cached.lng)) {
    return positionFromFix(cached);
  }
  return null;
}

function paramId(raw: string | string[] | undefined): string | null {
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (Array.isArray(raw) && raw[0]) return raw[0];
  return null;
}

function showPlanHelp(opts: { editing: boolean; snap: boolean; terrain3d: boolean }) {
  const bits = [
    'Tap the map to add a waypoint. Tap a pin to select it, then tap the map to move it or use Delete.',
    'Shape: reverse direction, double back the same way, or close a loop to the start.',
    opts.editing
      ? 'Save updates this My trips entry on this phone. Area elevation is approximate.'
      : opts.snap
        ? 'Snap is on: taps land on nearby paths. Turn Snap off for exact placement. Refit rematches the whole line.'
        : 'Freehand: taps land where you tap. Turn Snap on to follow paths.',
  ];
  if (opts.terrain3d) {
    bits.push(
      '3D: tap the compass on the left for rotate, tilt and zoom. Long-press the hub for north-up.'
    );
  }
  Alert.alert('Plan a route', bits.join('\n\n'));
}

export default function PlanRouteScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ tripId?: string }>();
  const editingId = paramId(params.tripId);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const tiled = hasMapboxToken();
  const { terrain3d } = useMapStyle();
  const snapToPaths = useSyncExternalStore(
    subscribePreferences,
    getPlanSnapToPaths,
    getPlanSnapToPaths
  );

  useLayoutEffect(() => {
    navigation.setOptions({
      title: editingId ? 'Edit route' : 'Plan a route',
      headerRight: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="How to plan a route"
          onPress={() =>
            showPlanHelp({
              editing: editingId != null,
              snap: snapToPaths,
              terrain3d,
            })
          }
          hitSlop={8}
          style={{ paddingHorizontal: space.md }}
        >
          <Ionicons name="help-circle-outline" size={22} color={colors.textSoft} />
        </Pressable>
      ),
    });
  }, [navigation, editingId, snapToPaths, terrain3d]);
  const [self, setSelf] = useState<Position | null>(() => plannerSelfOrNull());
  const [locating, setLocating] = useState(() => plannerSelfOrNull() == null && !editingId);
  const [waypoints, setWaypoints] = useState<[number, number][]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [elevations, setElevations] = useState<(number | null)[] | null>(null);
  const [elevLoading, setElevLoading] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [loadedEdit, setLoadedEdit] = useState(!editingId);
  const [nameModal, setNameModal] = useState<{
    track: GpxTrack;
    summary: string;
    defaultName: string;
  } | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const waypointsRef = useRef(waypoints);
  waypointsRef.current = waypoints;
  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;
  /** User taps kept across snap-to-path densify, so nav can still number 1, 2, Finish. */
  const sketchStopsRef = useRef<[number, number][] | null>(null);
  const placeLock = useRef(Promise.resolve());

  const captureSketchStopsIfSparse = (pts: [number, number][]) => {
    if (pts.length >= 2 && pts.length <= 16) {
      sketchStopsRef.current = pts.map((p) => [p[0], p[1]] as [number, number]);
    } else if (pts.length < 2) {
      sketchStopsRef.current = null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await loadLastKnownFix();
      if (cancelled) return;
      const fromCache = plannerSelfOrNull();
      if (fromCache) {
        setSelf(fromCache);
        setLocating(false);
      }

      // Fresh device fix so Plan from the home screen isn't stuck on an old seed.
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') {
          setLocating(false);
          return;
        }
        const current = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (cancelled) return;
        const fix: LastKnownFix = {
          lat: current.coords.latitude,
          lng: current.coords.longitude,
          altitude: current.coords.altitude,
          accuracy: current.coords.accuracy,
          heading:
            current.coords.heading != null && current.coords.heading >= 0
              ? current.coords.heading
              : null,
          recordedAt: current.timestamp,
        };
        await saveLastKnownFix(fix);
        // Editing a saved trip keeps the route-start centre; otherwise use device GPS.
        if (!editingId) setSelf(positionFromFix(fix));
      } catch {
        // keep cache / waiting UI
      } finally {
        if (!cancelled) setLocating(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingId]);

  useEffect(() => {
    if (!editingId) {
      setLoadedEdit(true);
      return;
    }
    let cancelled = false;
    void loadSavedTrips().then((trips) => {
      if (cancelled) return;
      const trip = trips.find((t) => t.id === editingId);
      if (!trip) {
        Alert.alert('My trips', 'That saved route was not found.');
        setLoadedEdit(true);
        setLocating(false);
        return;
      }
      // Dense snapped saves stay editable, but keep more of the path than a sketch.
      const editable =
        trip.coordinates.length > SNAP_EDIT_MAX
          ? simplifyPolyline(trip.coordinates, {
              epsilonM: SNAP_EDIT_EPSILON_M,
              maxPoints: SNAP_EDIT_MAX,
            })
          : trip.coordinates;
      setWaypoints(editable);
      sketchStopsRef.current =
        trip.controlPoints && trip.controlPoints.length >= 2
          ? trip.controlPoints.map((p) => [p[0], p[1]] as [number, number])
          : editable.length <= 16
            ? editable.map((p) => [p[0], p[1]] as [number, number])
            : null;
      setElevations(null);
      setSelectedIndex(null);
      setRouteName(trip.name);
      const start = trip.coordinates[0];
      if (start) {
        setSelf(
          positionFromFix({
            lat: start[1],
            lng: start[0],
            recordedAt: Date.now(),
          })
        );
      }
      setLocating(false);
      setLoadedEdit(true);
    });
    return () => {
      cancelled = true;
    };
  }, [editingId]);

  const distanceM = useMemo(
    () => (waypoints.length >= 2 ? routeDistanceM(waypoints) : 0),
    [waypoints]
  );
  const puckSelf = useMemo(() => {
    if (!self) return null;
    const heading = polylineEndBearingDeg(waypoints);
    if (heading == null) return self;
    return { ...self, heading };
  }, [self, waypoints]);
  const elevLabel = useMemo(() => {
    if (!elevations || elevations.length !== waypoints.length) return null;
    return formatRouteElevation(routeElevationStats(elevations));
  }, [elevations, waypoints.length]);

  const elevProfile = useMemo(
    () => plannedElevationProfile(waypoints, elevations ?? undefined),
    [waypoints, elevations]
  );

  useEffect(() => {
    if (!loadedEdit) return;
    if (waypoints.length < 2) {
      setElevations(null);
      setElevLoading(false);
      return;
    }
    // Don't wipe elevations we just loaded for an edit until waypoints change.
    let cancelled = false;
    setElevLoading(true);
    const timer = setTimeout(() => {
      void lookupElevations(waypoints).then((elev) => {
        if (cancelled) return;
        setElevations(elev);
        setElevLoading(false);
      });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waypoints, loadedEdit]);

  const onPressMap = (lat: number, lng: number) => {
    if (snapping) return;
    const tap: [number, number] = [lng, lat];
    if (!snapToPaths) {
      if (selectedIndex != null) {
        setWaypoints((pts) => {
          const next = pts.map((p, i) => (i === selectedIndex ? tap : p));
          captureSketchStopsIfSparse(next);
          return next;
        });
        return;
      }
      setWaypoints((pts) => {
        const next = [...pts, tap];
        captureSketchStopsIfSparse(next);
        return next;
      });
      return;
    }
    placeLock.current = placeLock.current
      .then(async () => {
        const from = waypointsRef.current;
        const replaceIndex = selectedIndexRef.current;
        const replacing =
          replaceIndex != null && replaceIndex >= 0 && replaceIndex < from.length;
        const optimistic = replacing
          ? from.map((p, i) => (i === replaceIndex ? tap : p))
          : [...from, tap];
        waypointsRef.current = optimistic;
        setWaypoints(optimistic);
        const next = await placeSnappedWaypoint(
          from,
          tap,
          replacing ? replaceIndex : undefined
        );
        waypointsRef.current = next;
        setWaypoints(next);
        captureSketchStopsIfSparse(next);
      })
      .catch(() => {});
  };

  const onPressDraftWaypoint = (index: number) => {
    setSelectedIndex((cur) => (cur === index ? null : index));
  };

  const deleteSelected = () => {
    if (selectedIndex == null) return;
    setWaypoints((pts) => {
      const next = pts.filter((_, i) => i !== selectedIndex);
      captureSketchStopsIfSparse(next);
      return next;
    });
    setSelectedIndex(null);
  };

  const rematchRoute = async (opts?: { quietIfShort?: boolean }) => {
    if (waypoints.length < 2) {
      if (!opts?.quietIfShort) {
        Alert.alert('Snap to paths', 'Tap at least two points first.');
      }
      return;
    }
    if (!hasMapboxToken()) {
      Alert.alert('Snap to paths', 'Needs a Mapbox token and a network connection.');
      return;
    }
    setSnapping(true);
    try {
      const source =
        sketchStopsRef.current && sketchStopsRef.current.length >= 2
          ? sketchStopsRef.current
          : waypoints;
      captureSketchStopsIfSparse(source);
      const matched = await matchWalkingRoute(source);
      if (!matched) {
        Alert.alert(
          'Snap to paths',
          'Couldn’t match nearby paths. Check signal, or keep the straight taps.'
        );
        return;
      }
      waypointsRef.current = matched.coordinates;
      setWaypoints(matched.coordinates);
      setSelectedIndex(null);
      setElevations(null);
      if (matched.rawPointCount > matched.coordinates.length + 5) {
        Alert.alert(
          'Snapped',
          `Matched the path, then kept ${matched.coordinates.length} editable waypoints (from ${matched.rawPointCount}). Tap a point to move or delete it.`
        );
      }
    } finally {
      setSnapping(false);
    }
  };

  const applySketch = (next: {
    coordinates: [number, number][];
    elevations?: (number | null)[] | null;
    controlPoints?: [number, number][] | null;
  }) => {
    waypointsRef.current = next.coordinates;
    setWaypoints(next.coordinates);
    setSelectedIndex(null);
    if (next.elevations && next.elevations.length === next.coordinates.length) {
      setElevations(next.elevations);
    } else {
      setElevations(null);
    }
    if (next.controlPoints && next.controlPoints.length >= 2) {
      sketchStopsRef.current = next.controlPoints.map(
        (p) => [p[0], p[1]] as [number, number]
      );
    } else {
      captureSketchStopsIfSparse(next.coordinates);
    }
  };

  const currentSketch = () => ({
    coordinates: waypoints,
    elevations,
    controlPoints: sketchStopsRef.current,
  });

  const closeLoop = async () => {
    if (waypoints.length < 2) return;
    if (isPlanLoopClosed(waypoints)) {
      Alert.alert('Close loop', 'Start and finish are already together.');
      return;
    }
    setSnapping(true);
    try {
      applySketch(await closeLoopPlanSketch(currentSketch()));
    } finally {
      setSnapping(false);
    }
  };

  const openShapeMenu = () => {
    if (waypoints.length < 2 || snapping) return;
    Alert.alert(
      'Shape route',
      'Reverse start and finish, return the same way, or close back to the start.',
      [
        {
          text: 'Reverse direction',
          onPress: () => applySketch(reversePlanSketch(currentSketch())),
        },
        {
          text: 'Double back',
          onPress: () => applySketch(doubleBackPlanSketch(currentSketch())),
        },
        { text: 'Close loop', onPress: () => void closeLoop() },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const toggleSnapToPaths = () => {
    const next = !snapToPaths;
    void setPlanSnapToPaths(next);
    if (next && waypoints.length >= 2) {
      void rematchRoute({ quietIfShort: true });
    }
  };

  const save = () => {
    if (waypoints.length < 2) {
      Alert.alert('Plan route', 'Tap at least two points on the map.');
      return;
    }
    void (async () => {
      let elev =
        elevations && elevations.length === waypoints.length ? elevations : null;
      if (!elev) elev = await lookupElevations(waypoints);
      const stamp = new Date().toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
      });
      const defaultName = routeName.trim() || `Planned · ${stamp}`;
      const track = trackFromCoordinates(
        waypoints,
        defaultName,
        elev ?? undefined,
        { controlPoints: sketchStopsRef.current ?? undefined }
      );
      if (!track) return;
      const dist = formatTripDistance(routeDistanceM(track.coordinates));
      const elevTxt = formatRouteElevation(routeElevationStats(track.elevations));
      const summary = elevTxt ? `${dist} · ${elevTxt}` : dist;
      setNameModal({ track, summary, defaultName });
    })();
  };

  const confirmSave = (name: string) => {
    if (!nameModal) return;
    const { track, summary } = nameModal;
    setNameModal(null);
    void (async () => {
      try {
        if (editingId) {
          await updateSavedTrip(editingId, {
            name,
            coordinates: track.coordinates,
            elevations: track.elevations,
            controlPoints: track.controlPoints,
          });
          Alert.alert('Updated', `"${name}" · ${summary}`, [
            { text: 'Done', onPress: () => router.back() },
            {
              text: 'Send to Garmin',
              onPress: () => {
                promptSendRouteToGarmin({
                  name,
                  coordinates: track.coordinates,
                  elevations: track.elevations,
                });
              },
            },
          ]);
        } else {
          await saveTripFromTrack(track, { name });
          Alert.alert('Saved to My trips', `"${name}" · ${summary}`, [
            { text: 'Done', onPress: () => router.back() },
            {
              text: 'Send to Garmin',
              onPress: () => {
                promptSendRouteToGarmin({
                  name,
                  coordinates: track.coordinates,
                  elevations: track.elevations,
                });
              },
            },
          ]);
        }
      } catch (e) {
        Alert.alert('My trips', e instanceof Error ? e.message : 'Could not save');
      }
    })();
  };

  return (
    <View style={styles.root}>
      <NameTripModal
        visible={nameModal != null}
        title={editingId ? 'Rename & save' : 'Name this route'}
        message={nameModal ? `My trips · ${nameModal.summary}` : undefined}
        initialName={nameModal?.defaultName ?? ''}
        confirmLabel={editingId ? 'Update' : 'Save'}
        onCancel={() => setNameModal(null)}
        onConfirm={confirmSave}
      />
      <PartyMap
        self={puckSelf}
        buddies={[]}
        markers={[]}
        draftRoute={waypoints}
        selectedDraftIndex={selectedIndex}
        lockCamera
        onPressMap={onPressMap}
        onPressDraftWaypoint={onPressDraftWaypoint}
        snapDraftTaps={snapToPaths}
        style={StyleSheet.absoluteFill}
        size={tiled ? undefined : 360}
      />

      <View
        pointerEvents="box-none"
        style={[
          styles.overlay,
          {
            paddingTop: space.sm,
            paddingBottom: insets.bottom + space.md,
          },
        ]}
      >
        {tiled ? (
          <View pointerEvents="box-none" style={styles.layerFab}>
            <Map3dButton />
            <MapLayersButton />
          </View>
        ) : null}
        <ScrollView
          style={{ maxHeight: Math.min(windowHeight * 0.48, windowHeight - 160) }}
          contentContainerStyle={styles.bannerScroll}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
        <View style={styles.banner}>
          <Text style={styles.bannerBody} numberOfLines={2}>
            {[
              routeName,
              locating && !self
                ? 'Finding GPS…'
                : !self
                  ? 'Waiting for GPS'
                  : selectedIndex != null
                    ? `Waypoint ${selectedIndex + 1} selected`
                    : null,
              waypoints.length ? `${waypoints.length} pts` : null,
              distanceM > 0 ? formatTripDistance(distanceM) : null,
              elevLabel,
              !elevLabel && elevLoading ? 'elev…' : null,
              snapping ? 'snapping…' : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Tap ? for how to add points'}
          </Text>
          {elevProfile.length > 1 ? (
            <View
              style={styles.chart}
              onLayout={(e) => setChartWidth(e.nativeEvent.layout.width)}
            >
              {chartWidth > 0 ? (
                <ElevationChart planned={elevProfile} width={chartWidth} height={56} />
              ) : null}
            </View>
          ) : null}
          <View style={styles.actions}>
            {selectedIndex != null ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  onPress={deleteSelected}
                  disabled={snapping}
                  style={[styles.action, styles.actionDanger, snapping && styles.disabled]}
                >
                  <Text style={styles.actionText}>Delete</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelectedIndex(null)}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>Done</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setWaypoints((pts) => {
                    const next = pts.slice(0, -1);
                    captureSketchStopsIfSparse(next);
                    return next;
                  });
                  setSelectedIndex(null);
                }}
                disabled={waypoints.length === 0 || snapping}
                style={[styles.action, (waypoints.length === 0 || snapping) && styles.disabled]}
              >
                <Text style={styles.actionText}>Undo</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: snapToPaths }}
              accessibilityLabel={snapToPaths ? 'Snap to paths on' : 'Snap to paths off'}
              onPress={toggleSnapToPaths}
              disabled={snapping}
              style={[
                styles.action,
                snapToPaths && styles.actionPrimary,
                snapping && styles.disabled,
              ]}
            >
              <Text style={styles.actionText}>{snapToPaths ? 'Snap on' : 'Free'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void rematchRoute()}
              disabled={waypoints.length < 2 || snapping}
              style={[styles.action, (waypoints.length < 2 || snapping) && styles.disabled]}
            >
              <Text style={styles.actionText}>Refit</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Shape route"
              onPress={openShapeMenu}
              disabled={waypoints.length < 2 || snapping}
              style={[styles.action, (waypoints.length < 2 || snapping) && styles.disabled]}
            >
              <Text style={styles.actionText}>Shape</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                sketchStopsRef.current = null;
                setWaypoints([]);
                setSelectedIndex(null);
                setElevations(null);
              }}
              disabled={waypoints.length === 0 || snapping}
              style={[styles.action, (waypoints.length === 0 || snapping) && styles.disabled]}
            >
              <Text style={styles.actionText}>Clear</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={save}
              disabled={waypoints.length < 2 || snapping}
              style={[styles.action, styles.actionPrimary, (waypoints.length < 2 || snapping) && styles.disabled]}
            >
              <Text style={styles.actionText}>{editingId ? 'Update' : 'Save'}</Text>
            </Pressable>
          </View>
        </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    paddingHorizontal: space.md,
  },
  layerFab: {
    position: 'absolute',
    top: space.sm,
    right: space.md,
    gap: space.sm,
    alignItems: 'flex-end',
    zIndex: 2,
  },
  bannerScroll: { flexGrow: 0 },
  banner: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.md,
    gap: space.sm,
  },
  bannerBody: { color: colors.text, ...type.label },
  chart: { alignSelf: 'stretch', minHeight: 56 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  action: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  actionPrimary: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  actionDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  actionText: { color: colors.text, ...type.label },
  disabled: { opacity: 0.4 },
});
