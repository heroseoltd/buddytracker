/**
 * Route planner. Search for a place, tap the map, and the route follows paths
 * from stop to stop. Saves into Routes; from there it can be walked now or
 * attached to a planned trip.
 *
 * Params: ?tripId= edits a saved route. ?planId= returns the saved route to
 * the trip plan that asked for one.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ElevationChart } from '@/components/ElevationChart';
import { NameTripModal } from '@/components/NameTripModal';
import { PartyMap } from '@/components/PartyMap';
import { MapLayersButton, Map3dButton } from '@/components/MapLayersButton';
import { showDialog } from '@/lib/dialog';
import { lookupElevations } from '@/lib/elevationLookup';
import { promptSendRouteToGarmin } from '@/lib/exportGpx';
import {
  plannedElevationProfile,
  routeDistanceM,
  routeElevationStats,
  simplifyPolyline,
  trackFromCoordinates,
} from '@/lib/gpx';
import {
  getLastKnownFixSync,
  loadLastKnownFix,
  saveLastKnownFix,
  type LastKnownFix,
} from '@/lib/lastKnownLocation';
import { hasMapboxToken } from '@/lib/mapbox';
import { routeLeg, snapTapToFootpath } from '@/lib/mapMatch';
import { searchPlaces, type PlaceResult } from '@/lib/placeSearch';
import { getPlanSnapToPaths, setPlanSnapToPaths, subscribePreferences } from '@/lib/preferences';
import {
  EMPTY_PLAN,
  addStop,
  closeLoop,
  isLoopClosed,
  moveStop,
  outAndBackPlan,
  planCoordinates,
  planFromTrack,
  removeLastStop,
  removeStop,
  reroutePlan,
  reversePlan,
  straightLegMetres,
  straightRouter,
  type LegRouter,
  type LngLat,
  type RoutePlan,
} from '@/lib/routePlan';
import {
  loadSavedTrips,
  saveTripFromTrack,
  savedTripToTrack,
  updateSavedTrip,
} from '@/lib/savedTrips';
import { putRouteOnMap } from '@/lib/startTrip';
import { getState, isOnTrip } from '@/lib/store';
import { colors, radius, space, type } from '@/lib/theme';
import { getTripPlan, loadTripPlans, saveTripPlan } from '@/lib/tripPlans';
import { formatTripDistance } from '@/lib/tripSummary';
import { estimateWalkMinutes, formatWalkTime } from '@/lib/walkTime';
import type { Position } from '@/types/party';

/** Somewhere to point the camera when there is no GPS and no history. */
const BRITAIN = { lat: 54.4, lng: -3.3, zoom: 5.6 };
/** A saved route keeps at most this many points; more adds nothing on a hill. */
const SAVE_MAX_POINTS = 700;

const pathRouter: LegRouter = async (a, b) => {
  const leg = await routeLeg(a, b);
  return { coordinates: leg.coordinates, routed: leg.routed, offPathM: leg.offPathM };
};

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

/**
 * Camera centre when there is no position at all. One object for the life of
 * the app: the map treats a new `self` object as a move and re-centres.
 */
const PLACEHOLDER_SELF: Position = positionFromFix({ lat: BRITAIN.lat, lng: BRITAIN.lng, recordedAt: 0 });

/** Old hard-coded Scafell seed — ignore if still sitting in last-known storage. */
function isStaleDemoHill(lat: number, lng: number): boolean {
  return Math.abs(lat - 54.4542) < 0.08 && Math.abs(lng - -3.2119) < 0.08;
}

/** Prefer live GPS, then last-known — never a made-up position. */
function plannerSelfOrNull(): Position | null {
  const live = getState().positions[getState().selfId];
  if (live && Number.isFinite(live.lat) && Number.isFinite(live.lng)) {
    if (!isStaleDemoHill(live.lat, live.lng)) return live;
  }
  const cached = getLastKnownFixSync();
  if (cached && !isStaleDemoHill(cached.lat, cached.lng)) return positionFromFix(cached);
  return null;
}

function paramId(raw: string | string[] | undefined): string | null {
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (Array.isArray(raw) && raw[0]) return raw[0];
  return null;
}

function placeIcon(kind: string): keyof typeof Ionicons.glyphMap {
  if (kind === 'Summit' || kind === 'Col' || kind === 'Ridge' || kind === 'Mountains') return 'triangle-outline';
  if (kind === 'Car park') return 'car-outline';
  if (kind === 'Lake or tarn' || kind === 'Waterfall') return 'water-outline';
  if (kind === 'Pub') return 'beer-outline';
  if (kind === 'Café') return 'cafe-outline';
  if (kind === 'Town' || kind === 'Village' || kind === 'City' || kind === 'Hamlet') return 'business-outline';
  if (kind === 'Station') return 'train-outline';
  if (kind === 'Campsite' || kind === 'Hut' || kind === 'Bothy' || kind === 'Hostel') return 'bonfire-outline';
  return 'location-outline';
}

function showPlanHelp() {
  showDialog(
    'How to plan a route',
    [
      '1. Search for where you want to walk, or move the map there.',
      '2. Tap the map to set your start, then tap each place you want to go. The route follows paths between your taps.',
      '3. Drag a numbered stop to move it. Tap a stop to select it, then delete it or tap the map where it should go.',
      '4. Save it. You can then walk it now or add it to a planned trip.',
      '',
      'Where no mapped path is found the line is drawn straight, and the planner tells you. Times are estimates for a steady pace with no stops.',
    ].join('\n')
  );
}

export default function PlanRouteScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ tripId?: string; planId?: string }>();
  const editingId = paramId(params.tripId);
  const forPlanId = paramId(params.planId);
  const insets = useSafeAreaInsets();
  const tiled = hasMapboxToken();
  const followPaths = useSyncExternalStore(subscribePreferences, getPlanSnapToPaths, getPlanSnapToPaths);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: editingId ? 'Edit route' : 'Plan a route',
      headerRight: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="How to plan a route"
          onPress={showPlanHelp}
          hitSlop={8}
          style={{ paddingHorizontal: space.md }}
        >
          <Ionicons name="help-circle-outline" size={24} color={colors.textSoft} />
        </Pressable>
      ),
    });
  }, [navigation, editingId]);

  const [self, setSelf] = useState<Position | null>(() => plannerSelfOrNull());
  /** The map opened over the whole country because no position was known yet. */
  const openedWithoutPosition = useRef(plannerSelfOrNull() == null);
  const [locating, setLocating] = useState(() => plannerSelfOrNull() == null);
  const [plan, setPlan] = useState<RoutePlan>(EMPTY_PLAN);
  const planRef = useRef(plan);
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [working, setWorking] = useState(0);
  const [elevations, setElevations] = useState<(number | null)[] | null>(null);
  const [elevLoading, setElevLoading] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [loadedEdit, setLoadedEdit] = useState(!editingId);
  const [nameModal, setNameModal] = useState<{ summary: string; defaultName: string } | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(
    () => (plannerSelfOrNull() ? null : { ...BRITAIN, nonce: 1 })
  );

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'empty' | 'error'>('idle');
  const [searchOpen, setSearchOpen] = useState(false);
  /** A search result the user picked, offered as a one-tap start or next stop. */
  const [picked, setPicked] = useState<PlaceResult | null>(null);
  /** The last place searched for: a better default route name than a date. */
  const [nameHint, setNameHint] = useState('');

  const commit = useCallback((next: RoutePlan) => {
    planRef.current = next;
    setPlan(next);
  }, []);

  /** Route edits run one at a time, in the order the user made them. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback(
    (op: (current: RoutePlan) => Promise<RoutePlan>) => {
      setWorking((n) => n + 1);
      queue.current = queue.current
        .then(async () => {
          commit(await op(planRef.current));
        })
        .catch((e) => console.warn('route edit failed', e))
        .finally(() => setWorking((n) => n - 1));
    },
    [commit]
  );

  const activeRouter = followPaths && tiled ? pathRouter : straightRouter;
  const routerRef = useRef(activeRouter);
  routerRef.current = activeRouter;
  const followPathsRef = useRef(followPaths && tiled);
  followPathsRef.current = followPaths && tiled;

  // GPS: centre on the user when we can, without making them wait for it.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await loadLastKnownFix();
      if (cancelled) return;
      const goThere = (lat: number, lng: number) => {
        // Only when the map is still showing the whole country and the user
        // has not started drawing or opened a saved route.
        if (!openedWithoutPosition.current || editingId || planRef.current.stops.length > 0) return;
        openedWithoutPosition.current = false;
        setFlyTo({ lat, lng, zoom: 13.5, nonce: Date.now() });
      };
      const fromCache = plannerSelfOrNull();
      if (fromCache) {
        setSelf(fromCache);
        setLocating(false);
        goThere(fromCache.lat, fromCache.lng);
      }
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;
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
        setSelf(positionFromFix(fix));
        goThere(fix.lat, fix.lng);
      } catch {
        // No fix is fine: search and the map still work.
      } finally {
        if (!cancelled) setLocating(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingId]);

  // Editing: rebuild the stops and legs from the saved line.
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
        showDialog('Routes', 'That saved route was not found.');
        setLoadedEdit(true);
        return;
      }
      const rebuilt = planFromTrack(trip.coordinates as LngLat[], trip.controlPoints as LngLat[] | undefined);
      commit(rebuilt);
      setElevations(
        trip.elevations && trip.elevations.length === planCoordinates(rebuilt).length
          ? trip.elevations
          : null
      );
      setRouteName(trip.name);
      const start = trip.coordinates[0];
      if (start) setFlyTo({ lat: start[1], lng: start[0], zoom: 13, nonce: Date.now() });
      setLoadedEdit(true);
    });
    return () => {
      cancelled = true;
    };
  }, [editingId, commit]);

  const coords = useMemo(() => planCoordinates(plan), [plan]);
  const distanceM = useMemo(() => (coords.length >= 2 ? routeDistanceM(coords) : 0), [coords]);
  const elevStats = useMemo(
    () => (elevations && elevations.length === coords.length ? routeElevationStats(elevations) : null),
    [elevations, coords.length]
  );
  const minutes = useMemo(
    () =>
      estimateWalkMinutes({
        distanceM,
        ascentM: elevStats?.gainM ?? null,
        descentM: elevStats?.lossM ?? null,
      }),
    [distanceM, elevStats]
  );
  const elevProfile = useMemo(
    () => plannedElevationProfile(coords, elevations && elevations.length === coords.length ? elevations : undefined),
    [coords, elevations]
  );
  const straightM = useMemo(() => straightLegMetres(plan), [plan]);
  const loopClosed = useMemo(() => isLoopClosed(plan), [plan]);
  const busy = working > 0;

  // Heights for the line, a moment after it stops changing.
  useEffect(() => {
    if (!loadedEdit) return;
    if (coords.length < 2) {
      setElevations(null);
      setElevLoading(false);
      return;
    }
    if (elevations && elevations.length === coords.length) return;
    let cancelled = false;
    setElevLoading(true);
    const timer = setTimeout(() => {
      void lookupElevations(coords).then((elev) => {
        if (cancelled) return;
        setElevations(elev);
        setElevLoading(false);
      });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coords, loadedEdit]);

  /** Add a stop: shown at once as a straight line, then redrawn along paths. */
  const addStopAt = useCallback(
    (tap: LngLat) => {
      enqueue(async (current) => {
        const pt = followPathsRef.current ? await snapTapToFootpath(tap) : tap;
        const quick = await addStop(current, pt, straightRouter);
        if (quick === current) return current;
        if (!followPathsRef.current || quick.legs.length === 0) return quick;
        commit(quick);
        return addStop(current, pt, routerRef.current);
      });
      setElevations(null);
    },
    [enqueue, commit]
  );

  const onPressMap = (lat: number, lng: number) => {
    setSearchOpen(false);
    Keyboard.dismiss();
    if (Date.now() - stopTouchedAt.current < 400) return;
    const tap: LngLat = [lng, lat];
    const moving = selectedRef.current;
    if (moving != null) {
      setSelected(null);
      enqueue(async (current) => {
        const pt = followPathsRef.current ? await snapTapToFootpath(tap) : tap;
        return moveStop(current, moving, pt, routerRef.current);
      });
      setElevations(null);
      return;
    }
    addStopAt(tap);
  };

  /**
   * When a stop was last tapped or dropped. On some phones the map also reports
   * a tap at that spot, which would add a stop on top of the one just touched.
   */
  const stopTouchedAt = useRef(0);

  const onPressStop = (index: number) => {
    stopTouchedAt.current = Date.now();
    setSelected((cur) => (cur === index ? null : index));
  };

  /** A stop was dragged: land it on the nearest path and redraw its two legs. */
  const onMoveStop = (index: number, lat: number, lng: number) => {
    stopTouchedAt.current = Date.now();
    setSelected(null);
    const drop: LngLat = [lng, lat];
    enqueue(async (current) => {
      const pt = followPathsRef.current ? await snapTapToFootpath(drop) : drop;
      return moveStop(current, index, pt, routerRef.current);
    });
    setElevations(null);
  };

  const deleteSelected = () => {
    const index = selected;
    if (index == null) return;
    setSelected(null);
    enqueue((current) => removeStop(current, index, routerRef.current));
    setElevations(null);
  };

  const undo = () => {
    setSelected(null);
    enqueue(async (current) => removeLastStop(current));
    setElevations(null);
  };

  const backToStart = () => {
    setSelected(null);
    enqueue((current) => closeLoop(current, routerRef.current));
    setElevations(null);
  };

  const outAndBack = () => {
    setSelected(null);
    enqueue(async (current) => outAndBackPlan(current));
    setElevations(null);
  };

  const toggleFollowPaths = () => {
    const next = !followPaths;
    void setPlanSnapToPaths(next);
    if (planRef.current.stops.length >= 2) {
      enqueue((current) => reroutePlan(current, next && tiled ? pathRouter : straightRouter));
      setElevations(null);
    }
  };

  const clearRoute = () => {
    setSelected(null);
    enqueue(async () => EMPTY_PLAN);
    setElevations(null);
  };

  const openMore = () => {
    const hasRoute = plan.stops.length >= 2;
    showDialog('Route options', undefined, [
      ...(hasRoute
        ? [
            {
              text: 'Reverse direction',
              onPress: () => {
                enqueue(async (current) => reversePlan(current));
                setElevations(null);
              },
            },
          ]
        : []),
      {
        text: followPaths ? 'Draw straight lines instead of following paths' : 'Follow paths between stops',
        onPress: toggleFollowPaths,
      },
      ...(hasRoute
        ? [
            {
              text: 'Send to Garmin',
              onPress: () =>
                promptSendRouteToGarmin({
                  name: routeName.trim() || 'Planned route',
                  coordinates: coords,
                  elevations: elevations ?? undefined,
                }),
            },
          ]
        : []),
      ...(plan.stops.length > 0
        ? [{ text: 'Clear the whole route', style: 'destructive' as const, onPress: clearRoute }]
        : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  // Search as you type.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || picked?.name === q) {
      setResults([]);
      setSearchState('idle');
      return;
    }
    const ctrl = new AbortController();
    setSearchState('loading');
    const timer = setTimeout(() => {
      const near = self ? { lat: self.lat, lng: self.lng } : null;
      searchPlaces(q, near, ctrl.signal)
        .then((found) => {
          if (ctrl.signal.aborted) return;
          setResults(found);
          setSearchState(found.length === 0 ? 'empty' : 'idle');
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setResults([]);
          setSearchState('error');
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const pickPlace = (place: PlaceResult) => {
    Keyboard.dismiss();
    setSearchOpen(false);
    setPicked(place);
    setNameHint(place.name);
    setQuery(place.name);
    setFlyTo({ lat: place.lat, lng: place.lng, zoom: place.zoom, nonce: Date.now() });
  };

  const goToMyLocation = () => {
    if (self) setFlyTo({ lat: self.lat, lng: self.lng, zoom: 14.5, nonce: Date.now() });
    else showDialog('Your location', 'No GPS fix yet. Search for a place or move the map instead.');
  };

  const save = () => {
    if (plan.stops.length < 2) {
      showDialog('Plan a route', 'Tap at least two places on the map first.');
      return;
    }
    const stamp = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const bits = [formatTripDistance(distanceM)];
    if (elevStats?.gainM != null) bits.push(`${Math.round(elevStats.gainM)} m up`);
    if (minutes > 0) bits.push(formatWalkTime(minutes));
    setNameModal({
      summary: bits.join(' · '),
      defaultName: routeName.trim() || nameHint || `Route · ${stamp}`,
    });
  };

  const confirmSave = (name: string) => {
    if (!nameModal) return;
    const { summary } = nameModal;
    setNameModal(null);
    void (async () => {
      try {
        const full = planCoordinates(planRef.current);
        const line =
          full.length > SAVE_MAX_POINTS
            ? simplifyPolyline(full, { epsilonM: 5, maxPoints: SAVE_MAX_POINTS })
            : full;
        const elev =
          line === full && elevations && elevations.length === full.length
            ? elevations
            : await lookupElevations(line);
        const track = trackFromCoordinates(line, name, elev ?? undefined, {
          controlPoints: planRef.current.stops,
        });
        if (!track) return;

        const saved = editingId
          ? await updateSavedTrip(editingId, {
              name,
              coordinates: track.coordinates,
              elevations: track.elevations,
              controlPoints: track.controlPoints,
            })
          : await saveTripFromTrack(track, { name });
        if (!saved) {
          showDialog('Routes', 'Could not save the route.');
          return;
        }

        if (forPlanId) {
          await loadTripPlans();
          const tripPlan = getTripPlan(forPlanId);
          if (tripPlan) await saveTripPlan({ ...tripPlan, routeId: saved.id });
          router.back();
          return;
        }

        const walkNow = () => {
          const { followName } = putRouteOnMap(savedTripToTrack(saved));
          router.replace({
            pathname: '/(tabs)/map',
            params: { follow: followName, t: String(Date.now()) },
          });
        };
        showDialog(editingId ? 'Route updated' : 'Route saved', `“${name}” · ${summary}`, [
          {
            text: isOnTrip() ? 'Use on this trip now' : 'Walk it now',
            onPress: walkNow,
          },
          {
            text: 'Plan a trip with this route',
            onPress: () =>
              router.replace({ pathname: '/trip-plan', params: { routeId: saved.id } }),
          },
          {
            text: 'Send to Garmin',
            onPress: () =>
              promptSendRouteToGarmin({
                name,
                coordinates: track.coordinates,
                elevations: track.elevations,
              }),
          },
          { text: 'Done', style: 'cancel', onPress: () => router.back() },
        ]);
      } catch (e) {
        showDialog('Routes', e instanceof Error ? e.message : 'Could not save the route.');
      }
    })();
  };

  const hint = (() => {
    if (selected != null) return `Stop ${selected + 1} selected. Drag it, tap the map where it should go, or delete it.`;
    if (plan.stops.length === 0) {
      return locating && !self
        ? 'Finding your location… or search for where you want to walk.'
        : 'Search for a place or move the map, then tap to set your start.';
    }
    if (plan.stops.length === 1) {
      return followPaths && tiled
        ? 'Now tap where you want to go. The route follows paths.'
        : 'Now tap where you want to go.';
    }
    return 'Tap to keep adding. Drag a numbered stop to move it, or tap it to delete.';
  })();

  const mapSelf = self ?? PLACEHOLDER_SELF;
  const pickedAction =
    picked && selected == null
      ? plan.stops.length === 0
        ? `Start at ${picked.name}`
        : `Route to ${picked.name}`
      : null;

  return (
    <View style={styles.root}>
      <NameTripModal
        visible={nameModal != null}
        title={editingId ? 'Rename and save' : 'Name this route'}
        message={nameModal?.summary}
        initialName={nameModal?.defaultName ?? ''}
        confirmLabel={editingId ? 'Update' : 'Save route'}
        onCancel={() => setNameModal(null)}
        onConfirm={confirmSave}
      />
      <PartyMap
        self={mapSelf}
        hideSelf={!self}
        buddies={[]}
        markers={[]}
        draftRoute={coords}
        draftStops={plan.stops}
        selectedDraftIndex={selected}
        lockCamera
        flyTo={flyTo}
        onPressMap={onPressMap}
        onPressDraftWaypoint={onPressStop}
        onMoveDraftStop={onMoveStop}
        snapDraftTaps={followPaths}
        style={StyleSheet.absoluteFill}
        size={tiled ? undefined : 360}
      />

      {/* Search */}
      <View pointerEvents="box-none" style={styles.top}>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.textSoft} />
          <TextInput
            accessibilityLabel="Search for a place"
            value={query}
            onChangeText={(text) => {
              setPicked(null);
              setQuery(text);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            placeholder="Search a hill, village, car park or postcode"
            placeholderTextColor={colors.textFaint}
            returnKeyType="search"
            autoCorrect={false}
            style={styles.searchInput}
          />
          {searchState === 'loading' ? (
            <ActivityIndicator size="small" color={colors.textSoft} />
          ) : query.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={10}
              onPress={() => {
                setQuery('');
                setPicked(null);
                setSearchOpen(false);
              }}
            >
              <Ionicons name="close-circle" size={20} color={colors.textSoft} />
            </Pressable>
          ) : null}
        </View>

        {searchOpen && query.trim().length >= 2 && (results.length > 0 || searchState === 'empty' || searchState === 'error') ? (
          <View style={styles.results}>
            {results.map((place) => (
              <Pressable
                key={place.id}
                accessibilityRole="button"
                accessibilityLabel={`${place.name}, ${place.kind}`}
                onPress={() => pickPlace(place)}
                style={({ pressed }) => [styles.resultRow, pressed && styles.resultPressed]}
              >
                <Ionicons name={placeIcon(place.kind)} size={20} color={colors.textSoft} />
                <View style={styles.resultText}>
                  <Text style={styles.resultName} numberOfLines={1}>
                    {place.name}
                  </Text>
                  <Text style={styles.resultDetail} numberOfLines={1}>
                    {[place.kind, place.detail].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </Pressable>
            ))}
            {searchState === 'empty' ? (
              <Text style={styles.resultNote}>
                Nothing found. Try another spelling (for example “Cat Bells”), or the nearest village.
              </Text>
            ) : null}
            {searchState === 'error' ? (
              <Text style={styles.resultNote}>
                Search needs a connection. You can still move the map and tap.
              </Text>
            ) : null}
          </View>
        ) : null}

        <View pointerEvents="box-none" style={styles.mapButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to my location"
            onPress={goToMyLocation}
            style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
          >
            <Ionicons name="locate" size={22} color={colors.text} />
          </Pressable>
          {tiled ? (
            <>
              <Map3dButton />
              <MapLayersButton />
            </>
          ) : null}
        </View>
      </View>

      {/* Route panel. Sized to its content so the map above it stays tappable. */}
      <View style={[styles.panel, { paddingBottom: insets.bottom + space.md }]}>
        <Text style={styles.hint}>{hint}</Text>

        {pickedAction ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const place = picked;
              if (!place) return;
              setPicked(null);
              addStopAt([place.lng, place.lat]);
            }}
            style={({ pressed }) => [styles.pickedButton, pressed && styles.pressed]}
          >
            <Ionicons name="flag-outline" size={18} color={colors.text} />
            <Text style={styles.pickedText} numberOfLines={1}>
              {pickedAction}
            </Text>
          </Pressable>
        ) : null}

        {plan.stops.length >= 2 ? (
          <>
            <View style={styles.stats}>
              <Stat label="Distance" value={formatTripDistance(distanceM)} />
              <Stat
                label="Ascent"
                value={
                  elevStats?.gainM != null
                    ? `${Math.round(elevStats.gainM)} m`
                    : elevLoading
                      ? '…'
                      : '—'
                }
              />
              <Stat label="Walking time" value={minutes > 0 ? formatWalkTime(minutes) : '—'} />
            </View>
            {elevProfile.length > 1 ? (
              <View style={styles.chart} onLayout={(e) => setChartWidth(e.nativeEvent.layout.width)}>
                {chartWidth > 0 ? (
                  <ElevationChart planned={elevProfile} width={chartWidth} height={52} />
                ) : null}
              </View>
            ) : null}
            {straightM > 30 ? (
              <Text style={styles.warning}>
                About {formatTripDistance(straightM)} is drawn as a straight line: no mapped path was
                found there. Check it before you rely on it.
              </Text>
            ) : null}
          </>
        ) : null}

        {selected != null ? (
          <View style={styles.actions}>
            <ActionButton label="Delete stop" icon="trash-outline" danger onPress={deleteSelected} />
            <ActionButton label="Keep it" icon="checkmark" onPress={() => setSelected(null)} />
          </View>
        ) : (
          <View style={styles.actions}>
            <ActionButton
              label="Undo"
              icon="arrow-undo-outline"
              onPress={undo}
              disabled={plan.stops.length === 0}
            />
            <ActionButton
              label="Back to start"
              icon="sync-outline"
              onPress={backToStart}
              disabled={plan.stops.length < 2 || loopClosed}
            />
            <ActionButton
              label="Out and back"
              icon="swap-horizontal-outline"
              onPress={outAndBack}
              disabled={plan.stops.length < 2 || loopClosed}
            />
            <ActionButton label="More" icon="ellipsis-horizontal" onPress={openMore} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={editingId ? 'Update route' : 'Save route'}
              onPress={save}
              disabled={plan.stops.length < 2 || busy}
              style={({ pressed }) => [
                styles.save,
                (plan.stops.length < 2 || busy) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.saveText}>{editingId ? 'Update' : 'Save route'}</Text>
              )}
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function ActionButton({
  label,
  icon,
  onPress,
  disabled,
  danger,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.action,
        danger && styles.actionDanger,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  top: {
    position: 'absolute',
    top: space.sm,
    left: space.md,
    right: space.md,
    gap: space.sm,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    ...type.body,
    paddingVertical: space.sm,
  },
  results: {
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 54,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  resultPressed: { backgroundColor: colors.accentSoft },
  resultText: { flex: 1 },
  resultName: { color: colors.text, ...type.heading },
  resultDetail: { color: colors.textSoft, ...type.caption },
  resultNote: { color: colors.textSoft, ...type.label, padding: space.md },
  mapButtons: { alignSelf: 'flex-end', alignItems: 'flex-end', gap: space.sm },
  roundButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
  },

  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.sm,
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radius.lg + 6,
    borderTopRightRadius: radius.lg + 6,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.line,
  },
  hint: { color: colors.text, ...type.body },
  pickedButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  pickedText: { flex: 1, color: colors.text, ...type.heading },
  stats: { flexDirection: 'row', gap: space.sm },
  stat: {
    flex: 1,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  statValue: { color: colors.text, ...type.title },
  statLabel: { color: colors.textSoft, ...type.caption },
  chart: { alignSelf: 'stretch', minHeight: 52 },
  warning: { color: colors.warn, ...type.label },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  actionDanger: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
  actionText: { color: colors.text, ...type.label },
  save: {
    flexGrow: 1,
    minHeight: 44,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  saveText: { color: '#fff', ...type.heading, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
