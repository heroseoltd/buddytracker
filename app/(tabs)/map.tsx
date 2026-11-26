import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NameTripModal } from '@/components/NameTripModal';
import { useDeviceHeading } from '@/components/CompassCard';
import { ElevationChart } from '@/components/ElevationChart';
import { GpxNavHud } from '@/components/GpxNavHud';
import { NavDashboard } from '@/components/NavDashboard';
import { MapHeaderStatus, PartyMap, mapLegendDetails } from '@/components/PartyMap';
import { MapLayersButton, openMapLayersMenu } from '@/components/MapLayersButton';
import { MarkerIcon } from '@/components/PartyMap/MarkerIcon';
import { MapMessageToast } from '@/components/MapMessageToast';
import { MapMarkerToast } from '@/components/MapMarkerToast';
import { MapRallyBanner } from '@/components/MapRallyBanner';
import { MapSosBanner } from '@/components/MapSosBanner';
import { MarkerComposer, type MarkerComposerResult } from '@/components/MarkerComposer';
import { PhotoLightbox, type PhotoLightboxAction } from '@/components/PhotoLightbox';
import { SOSButton } from '@/components/SOSButton';
import { useOfflineMaps } from '@/hooks/useOfflineMaps';
import { useParty, useStore } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { useSOS } from '@/hooks/useSOS';
import { bearingDeg, distanceM, formatDistance } from '@/lib/bearing';
import { nearestPointOnTrack } from '@/lib/gpxNav';
import { ensureNavAlertChannel, notifyWrongTurn } from '@/lib/gpxNavAlerts';
import { trackFromCoordinates, routeDistanceM, formatRouteElevation, remainingAscentM, routeElevationStats, plannedElevationProfile, recordedElevationProfile, type GpxTrack } from '@/lib/gpx';
import { lookupElevations } from '@/lib/elevationLookup';
import { promptSendRouteToGarmin } from '@/lib/exportGpx';
import { hasMapboxToken } from '@/lib/mapbox';
import { matchWalkingRoute, placeSnappedWaypoint } from '@/lib/mapMatch';
import {
  closeLoopPlanSketch,
  doubleBackPlanSketch,
  isPlanLoopClosed,
  reversePlanSketch,
} from '@/lib/planShape';
import { useMapStyle } from '@/lib/mapStyle';
import { openInMaps } from '@/lib/navigate';
import { getExpeditionMode, getPlanSnapToPaths, setPlanSnapToPaths, subscribePreferences } from '@/lib/preferences';
import {
  addGpxTrack,
  addMarker,
  callRally,
  deleteCommunityMarker,
  deleteMarker,
  getState,
  leaveParty,
  refreshNearbyCommunityMarkers,
  setMemberStatus,
  setTrailRecordingPaused,
  subscribe,
} from '@/lib/store';
import { fetchWeatherBundle, type WeatherAlert, type WeatherIconName } from '@/lib/weather';
import { elevationFromTrail, formatTripDistance, trailDistance } from '@/lib/tripSummary';
import { colors, radius, space, type } from '@/lib/theme';
import type { CommunityMarker, MapMarker, MarkerType, MemberStatus } from '@/types/party';
import { showDialog } from '@/lib/dialog';
import * as Clipboard from 'expo-clipboard';
import { GroupWatchBanner } from '@/components/GroupWatchBanner';
import { useGroupWatch } from '@/hooks/useGroupWatch';
import { osGridRefFor } from '@/lib/osGrid';
import { routeSummaryLine } from '@/lib/routeSummary';
import { getSavedTrips, loadSavedTrips, saveTripFromTrack, savedTripToTrack } from '@/lib/savedTrips';
import { putRouteOnMap } from '@/lib/startTrip';
import { hasSupabaseConfig } from '@/lib/supabase';

const MARKER_TYPES: { type: MarkerType; label: string }[] = [
  { type: 'meet_here', label: 'Meet here' },
  { type: 'cars', label: 'Cars' },
  { type: 'summit', label: 'Summit' },
  { type: 'bail_out', label: 'Bail-out' },
  { type: 'hazard', label: 'Hazard' },
  { type: 'water', label: 'Water' },
  { type: 'camp', label: 'Camp' },
  { type: 'viewpoint', label: 'Viewpoint' },
];

const MARKER_LABEL: Record<MarkerType, string> = {
  hazard: 'Hazard',
  water: 'Water',
  camp: 'Camp',
  viewpoint: 'Viewpoint',
  meet_here: 'Meet here',
  cars: 'Cars',
  summit: 'Summit',
  bail_out: 'Bail-out',
};

const STATUS_OPTIONS: { status: MemberStatus | null; label: string }[] = [
  { status: null, label: 'Clear status' },
  { status: 'resting', label: 'Resting' },
  { status: 'at_camp', label: 'At camp' },
  { status: 'going_ahead', label: 'Going ahead' },
  { status: 'turning_back', label: 'Turning back' },
];

const STATUS_LABEL: Record<MemberStatus, string> = {
  resting: 'Resting',
  at_camp: 'At camp',
  going_ahead: 'Going ahead',
  turning_back: 'Turning back',
};

/** Survives map remounts so a loop doesn't re-snap to the finish. */
let persistedNavHint: { trackId: string; seg: number; alongM: number } | null = null;

export default function MapScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { focus, t, follow } = useLocalSearchParams<{ focus?: string; t?: string; follow?: string }>();
  /** Name of a route to start following as soon as it is on the map. */
  const followParam = typeof follow === 'string' ? follow : follow?.[0] ?? null;
  const focusUserId = typeof focus === 'string' ? focus : focus?.[0] ?? null;
  const focusNonce = typeof t === 'string' ? t : t?.[0] ?? null;
  const { self, buddies, markers, communityMarkers, nearbyCount, trails } = usePartyPositions();
  const { party, self: membership, isOnline, setOnline, queuedWrites, isSharing, memberships, onTrip } =
    useParty();
  const store = useStore();
  const {
    active: activeSos,
    acknowledge,
    acksFor,
    nameFor: sosNameFor,
    raise,
    selfId: sosSelfId,
  } = useSOS();
  const { status: offline, download, remove } = useOfflineMaps(party.id);
  const expeditionMode = useSyncExternalStore(
    subscribePreferences,
    getExpeditionMode,
    getExpeditionMode
  );
  const snapToPaths = useSyncExternalStore(
    subscribePreferences,
    getPlanSnapToPaths,
    getPlanSnapToPaths
  );
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [composeType, setComposeType] = useState<MarkerType | null>(null);
  const [composeAt, setComposeAt] = useState<{ lat: number; lng: number } | null>(null);
  /** After choosing a type from +, wait for a map tap (or “my location”). */
  const [placeType, setPlaceType] = useState<MarkerType | null>(null);
  /** Local recenter (my location) — separate from buddy focus via URL. */
  const [locateTarget, setLocateTarget] = useState<{
    userId: string;
    nonce: string;
  } | null>(null);
  /** Keep re-centering on an SOS buddy while navigating to them. */
  const [sosFollowUserId, setSosFollowUserId] = useState<string | null>(null);
  /** Fly the map to an active rally pin. */
  const [rallyFocus, setRallyFocus] = useState<{
    lat: number;
    lng: number;
    nonce: string;
  } | null>(null);
  const [navTrackId, setNavTrackId] = useState<string | null>(null);
  const [navStartedAt, setNavStartedAt] = useState<number | null>(null);
  const [navPaused, setNavPaused] = useState(false);
  const [navPausedMs, setNavPausedMs] = useState(0);
  const [navPauseStartedAt, setNavPauseStartedAt] = useState<number | null>(null);
  const [followCamera, setFollowCamera] = useState(true);
  const [elevExpanded, setElevExpanded] = useState(false);
  const [navTick, setNavTick] = useState(Date.now());
  /** Tap waypoints on the map to sketch a followable route. */
  const [planningRoute, setPlanningRoute] = useState(false);
  const [planWaypoints, setPlanWaypoints] = useState<[number, number][]>([]);
  const [planSelectedIndex, setPlanSelectedIndex] = useState<number | null>(null);
  const [planElevations, setPlanElevations] = useState<(number | null)[] | null>(null);
  const [planElevLoading, setPlanElevLoading] = useState(false);
  const [planSnapping, setPlanSnapping] = useState(false);
  const [planNameModal, setPlanNameModal] = useState<{
    track: GpxTrack;
    summary: string;
    defaultName: string;
  } | null>(null);
  const [planChartWidth, setPlanChartWidth] = useState(0);
  const planWaypointsRef = useRef(planWaypoints);
  planWaypointsRef.current = planWaypoints;
  const planSelectedIndexRef = useRef(planSelectedIndex);
  planSelectedIndexRef.current = planSelectedIndex;
  const planPlaceLock = useRef(Promise.resolve());
  /** User taps kept across snap-to-path densify, so nav can still number 1, 2, Finish. */
  const planStopsRef = useRef<[number, number][] | null>(null);
  /** Pending rally duration (null = now) while waiting for a map tap. */
  const [rallyPendingMinutes, setRallyPendingMinutes] = useState<number | null | undefined>(
    undefined
  );
  const [tick, setTick] = useState(Date.now());
  const [photoView, setPhotoView] = useState<{
    uri: string;
    title: string;
    caption: string | null;
    actions: PhotoLightboxAction[];
  } | null>(null);
  const [weatherShort, setWeatherShort] = useState<string | null>(null);
  const [weatherLine, setWeatherLine] = useState<string | null>(null);
  const [weatherIconName, setWeatherIconName] = useState<WeatherIconName | null>(null);
  const [weatherAlert, setWeatherAlert] = useState<WeatherAlert | null>(null);
  const [gpxTracks, setGpxTracks] = useState(() => getState().gpxTracks);
  const tiled = hasMapboxToken();
  const mapStyle = useMapStyle();
  const deviceHeading = useDeviceHeading(true, {
    heading: self?.heading ?? null,
    speed: self?.speed ?? null,
  }, { preferCompass: true });

  useEffect(() => subscribe(() => setGpxTracks(getState().gpxTracks)), []);

  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const activeRally = useMemo(() => {
    const live = markers.filter(
      (m) =>
        m.type === 'meet_here' &&
        m.rallyAt != null &&
        m.rallyAt > tick - 2 * 60_000
    );
    if (live.length === 0) return null;
    return [...live].sort((a, b) => (a.rallyAt ?? 0) - (b.rallyAt ?? 0))[0];
  }, [markers, tick]);

  const rallyMinsLeft = activeRally?.rallyAt != null
    ? Math.max(0, Math.ceil((activeRally.rallyAt - tick) / 60_000))
    : null;

  // Drop rally camera focus once the rally expires or is removed.
  useEffect(() => {
    if (!activeRally) setRallyFocus(null);
  }, [activeRally]);

  // Buddy focus from the Buddies tab wins over a prior “center on me”.
  useEffect(() => {
    setLocateTarget(null);
  }, [focusUserId, focusNonce]);

  // Drop SOS follow when the alarm clears or the member leaves sharing.
  useEffect(() => {
    if (!activeSos) {
      setSosFollowUserId(null);
      return;
    }
    if (sosFollowUserId && sosFollowUserId !== activeSos.userId) {
      setSosFollowUserId(null);
    }
  }, [activeSos, sosFollowUserId]);

  // While navigating to an SOS buddy, re-center as their pin moves.
  useEffect(() => {
    if (!sosFollowUserId) return;
    const bump = () =>
      setLocateTarget({ userId: sosFollowUserId, nonce: String(Date.now()) });
    bump();
    const id = setInterval(bump, 8_000);
    return () => clearInterval(id);
  }, [sosFollowUserId]);

  const mapFocusUserId = locateTarget?.userId ?? focusUserId;
  const mapFocusNonce = locateTarget?.nonce ?? focusNonce;

  const labelForTrack = (track: GpxTrack): string => {
    if (!track.userId) return track.name;
    if (track.userId === membership?.userId) {
      return track.name.includes('You') ? track.name : `${track.name} · You`;
    }
    const who =
      memberships.find((m) => m.userId === track.userId)?.displayName ?? null;
    if (!who) return track.name;
    return track.name.includes(who) ? track.name : `${track.name} · ${who}`;
  };

  const centerOnMe = () => {
    setSosFollowUserId(null);
    if (!self || !membership) {
      showDialog('Location', 'Waiting for a GPS fix.');
      return;
    }
    setFollowCamera(true);
    setLocateTarget({ userId: membership.userId, nonce: String(Date.now()) });
  };

  const onUserPan = useCallback(() => {
    setFollowCamera(false);
  }, []);

  const goToStart = useCallback(() => {
    if (!onTrip) {
      router.replace('/onboarding');
      return;
    }
    showDialog(
      'Back to start?',
      'Leave this live trip and return to Start / Join. Save from the Trip tab first if you want this walk in Completed trips.',
      [
        { text: 'Stay', style: 'cancel' },
        { text: 'Trip tab', onPress: () => router.push('/(tabs)/trip') },
        {
          text: 'Leave trip',
          style: 'destructive',
          onPress: () => {
            void leaveParty().then(() => router.replace('/onboarding'));
          },
        },
      ]
    );
  }, [router, onTrip]);

  useEffect(() => {
    if (!self) return;
    void refreshNearbyCommunityMarkers(self.lat, self.lng);
  }, [self?.lat != null ? self.lat.toFixed(2) : null, self?.lng != null ? self.lng.toFixed(2) : null]);

  useEffect(() => {
    if (!self) return;
    let cancelled = false;
    void fetchWeatherBundle(self.lat, self.lng).then((bundle) => {
      if (cancelled || !bundle) return;
      setWeatherShort(bundle.tempLabel);
      setWeatherIconName(bundle.icon);
      setWeatherLine(bundle.detailLine);
      setWeatherAlert(bundle.alert.level === 'none' ? null : bundle.alert);
    });
    return () => {
      cancelled = true;
    };
  }, [self?.lat != null ? self.lat.toFixed(2) : null, self?.lng != null ? self.lng.toFixed(2) : null]);

  const furthest = useMemo(() => {
    let name: string | null = null;
    let dist: number | null = null;
    for (const b of buddies) {
      if (b.distanceM == null) continue;
      if (dist == null || b.distanceM > dist) {
        dist = b.distanceM;
        name = b.membership.displayName;
      }
    }
    return { name, dist };
  }, [buddies]);

  const navTrack: GpxTrack | null = useMemo(() => {
    if (!navTrackId) return null;
    return gpxTracks.find((t) => t.id === navTrackId) ?? null;
  }, [navTrackId, gpxTracks]);

  // Remember what is being followed by name: a shared route swaps its
  // temporary id for the server's a moment after it is added.
  const navTrackNameRef = useRef<string | null>(null);
  if (navTrack) navTrackNameRef.current = navTrack.name;

  // Drop nav if the followed overlay was cleared.
  useEffect(() => {
    if (navTrackId && !gpxTracks.some((t) => t.id === navTrackId)) {
      const sameRoute = navTrackNameRef.current
        ? gpxTracks.find((t) => t.name === navTrackNameRef.current)
        : undefined;
      if (sameRoute) {
        setNavTrackId(sameRoute.id);
        return;
      }
      navTrackNameRef.current = null;
      setNavTrackId(null);
      setNavStartedAt(null);
      setNavPaused(false);
      setNavPausedMs(0);
      setNavPauseStartedAt(null);
      setElevExpanded(false);
      setTrailRecordingPaused(false);
    }
  }, [gpxTracks, navTrackId]);

  useEffect(() => {
    if (!navTrackId) return;
    setNavTick(Date.now());
    const id = setInterval(() => setNavTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [navTrackId]);

  const navSegHintRef = useRef<number | null>(null);
  const navAlongHintRef = useRef<number | null>(null);
  useEffect(() => {
    if (!navTrackId) {
      navSegHintRef.current = null;
      navAlongHintRef.current = null;
      persistedNavHint = null;
      return;
    }
    if (persistedNavHint?.trackId === navTrackId) {
      navSegHintRef.current = persistedNavHint.seg;
      navAlongHintRef.current = persistedNavHint.alongM;
    } else {
      navSegHintRef.current = 0;
      navAlongHintRef.current = 0;
      persistedNavHint = { trackId: navTrackId, seg: 0, alongM: 0 };
    }
  }, [navTrackId]);

  // Higher-rate GPS while following a route (battery trade-off is intentional).
  useEffect(() => {
    let cancelled = false;
    void import('@/lib/location').then(({ setNavigationGpsMode }) => {
      if (!cancelled) void setNavigationGpsMode(navTrackId != null);
    });
    return () => {
      cancelled = true;
      void import('@/lib/location').then(({ setNavigationGpsMode }) =>
        setNavigationGpsMode(false)
      );
    };
  }, [navTrackId]);

  const gpxNav = useMemo(() => {
    if (!self || !navTrack || navTrack.coordinates.length < 2) return null;
    try {
      const hint =
        navSegHintRef.current ??
        (persistedNavHint?.trackId === navTrack.id ? persistedNavHint.seg : 0);
      const alongHint =
        navAlongHintRef.current ??
        (persistedNavHint?.trackId === navTrack.id ? persistedNavHint.alongM : 0);
                  const snap = nearestPointOnTrack(self, navTrack.coordinates, {
                    hintSegmentIndex: hint,
                    hintAlongTrackM: alongHint,
                    gpsAccuracyM: self.accuracy,
                    controlPoints: navTrack.controlPoints,
                  });
      if (snap) {
        navSegHintRef.current = snap.segmentIndex;
        navAlongHintRef.current = snap.alongTrackM;
        persistedNavHint = { trackId: navTrack.id, seg: snap.segmentIndex, alongM: snap.alongTrackM };
      }
      return snap;
    } catch (e) {
      console.warn('gpx nav failed', e instanceof Error ? e.message : e);
      return null;
    }
  }, [self, navTrack]);

  const wrongTurnNotifiedRef = useRef(false);
  useEffect(() => {
    if (!navTrackId) {
      wrongTurnNotifiedRef.current = false;
      return;
    }
    void ensureNavAlertChannel();
  }, [navTrackId]);

  useEffect(() => {
    if (!gpxNav?.wrongTurn) {
      wrongTurnNotifiedRef.current = false;
      return;
    }
    if (wrongTurnNotifiedRef.current) return;
    wrongTurnNotifiedRef.current = true;
    void notifyWrongTurn(gpxNav.offCourseM);
  }, [gpxNav?.wrongTurn, gpxNav?.offCourseM]);

  const navRemainingAscentLabel = useMemo(() => {
    if (!navTrack || !gpxNav) return null;
    const rem = remainingAscentM(navTrack.elevations, gpxNav.segmentIndex);
    if (rem == null || rem < 5) return null;
    return `↑ ${Math.round(rem)} m left`;
  }, [navTrack, gpxNav]);

  const navRemainingDistanceLabel = useMemo(() => {
    if (!gpxNav || gpxNav.remainingM < 5) return null;
    return `${formatDistance(gpxNav.remainingM)} left`;
  }, [gpxNav]);

  const navElapsedMs = useMemo(() => {
    if (!navStartedAt) return 0;
    const pauseLive =
      navPaused && navPauseStartedAt != null ? Math.max(0, navTick - navPauseStartedAt) : 0;
    return Math.max(0, navTick - navStartedAt - navPausedMs - pauseLive);
  }, [navStartedAt, navPaused, navPauseStartedAt, navPausedMs, navTick]);

  const navSessionTrail = useMemo(() => {
    const all = store.trails[store.selfId] ?? [];
    if (!navStartedAt) return all;
    return all.filter((p) => p.recordedAt >= navStartedAt - 2_000);
  }, [store.trails, store.selfId, navStartedAt]);

  const navWalkDistanceM = useMemo(() => trailDistance(navSessionTrail), [navSessionTrail]);
  const navWalkGainM = useMemo(
    () => elevationFromTrail(navSessionTrail).gain,
    [navSessionTrail]
  );

  const navPlannedProfile = useMemo(
    () =>
      navTrack
        ? plannedElevationProfile(navTrack.coordinates, navTrack.elevations)
        : [],
    [navTrack]
  );
  const navRecordedProfile = useMemo(
    () => recordedElevationProfile(navSessionTrail),
    [navSessionTrail]
  );

  const navProgressLabel = useMemo(() => {
    return [navRemainingDistanceLabel, navRemainingAscentLabel].filter(Boolean).join(' · ') || null;
  }, [navRemainingDistanceLabel, navRemainingAscentLabel]);

  const following = navTrack != null;
  const followSelfNow =
    (following || mapStyle.terrain3d) &&
    followCamera &&
    !planningRoute &&
    !sosFollowUserId &&
    !rallyFocus;

  const mapSelf = useMemo(() => {
    if (!self) return null;
    const heading = deviceHeading ?? self.heading ?? null;
    if (heading == null || !Number.isFinite(heading) || heading < 0) return self;
    return { ...self, heading };
  }, [self, deviceHeading]);

  const followHeading =
    following && gpxNav != null && Number.isFinite(gpxNav.alongTrackBearingDeg)
      ? gpxNav.alongTrackBearingDeg
      : null;

  useEffect(() => {
    if (mapStyle.terrain3d) setFollowCamera(true);
  }, [mapStyle.terrain3d]);

  const startFollowTrack = (track: GpxTrack) => {
    navSegHintRef.current = 0;
    navAlongHintRef.current = 0;
    persistedNavHint = { trackId: track.id, seg: 0, alongM: 0 };
    setPlanningRoute(false);
    setNavTrackId(track.id);
    setNavStartedAt(Date.now());
    setNavPaused(false);
    setNavPausedMs(0);
    setNavPauseStartedAt(null);
    setFollowCamera(true);
    setElevExpanded(false);
    setTrailRecordingPaused(false);
  };

  const stopFollow = () => {
    setNavTrackId(null);
    setNavStartedAt(null);
    setNavPaused(false);
    setNavPausedMs(0);
    setNavPauseStartedAt(null);
    setFollowCamera(true);
    setElevExpanded(false);
    setTrailRecordingPaused(false);
  };

  // Who needs a look: off the route being followed, or any route on the map.
  const groupNotices = useGroupWatch(
    navTrack?.coordinates ?? (gpxTracks.length === 1 ? gpxTracks[0].coordinates : null)
  );

  // Saved routes are offered under "Follow a route".
  useEffect(() => {
    void loadSavedTrips();
  }, []);

  // Arriving from the planner or a planned trip ("Walk this route"): start
  // following the named route as soon as it is on the map.
  const followedParamRef = useRef<string | null>(null);
  useEffect(() => {
    if (!followParam) return;
    const key = `${followParam}|${focusNonce ?? ''}`;
    if (followedParamRef.current === key) return;
    const track = gpxTracks.find((g) => g.name === followParam);
    if (!track) return;
    followedParamRef.current = key;
    startFollowTrack(track);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followParam, focusNonce, gpxTracks]);

  const toggleNavPause = () => {
    if (!navTrackId) return;
    if (navPaused) {
      const extra = navPauseStartedAt != null ? Date.now() - navPauseStartedAt : 0;
      setNavPausedMs((ms) => ms + extra);
      setNavPauseStartedAt(null);
      setNavPaused(false);
      setTrailRecordingPaused(false);
    } else {
      setNavPauseStartedAt(Date.now());
      setNavPaused(true);
      setTrailRecordingPaused(true);
    }
  };

  const planDistanceM = useMemo(
    () => (planWaypoints.length >= 2 ? routeDistanceM(planWaypoints) : 0),
    [planWaypoints]
  );

  const planElevLabel = useMemo(() => {
    if (!planElevations || planElevations.length !== planWaypoints.length) return null;
    return formatRouteElevation(routeElevationStats(planElevations));
  }, [planElevations, planWaypoints.length]);

  const planElevProfile = useMemo(
    () => plannedElevationProfile(planWaypoints, planElevations ?? undefined),
    [planWaypoints, planElevations]
  );

  // Terrain elevation for the sketch (Open-Meteo). Debounced while tapping.
  useEffect(() => {
    if (!planningRoute || planWaypoints.length < 2) {
      setPlanElevations(null);
      setPlanElevLoading(false);
      return;
    }
    let cancelled = false;
    setPlanElevLoading(true);
    const timer = setTimeout(() => {
      void lookupElevations(planWaypoints).then((elev) => {
        if (cancelled) return;
        setPlanElevations(elev);
        setPlanElevLoading(false);
      });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [planningRoute, planWaypoints]);

  const openFollowRoute = () => {
    if (gpxTracks.length === 0) {
      // Nothing on the map yet: offer the routes saved on this phone.
      const saved = getSavedTrips().filter((r) => r.kind !== 'completed').slice(0, 8);
      showDialog(
        'Follow a route',
        saved.length > 0
          ? onTrip
            ? 'Pick a saved route. Everyone on the trip gets it on their map.'
            : 'Pick a saved route.'
          : 'You have no saved routes yet.',
        [
          ...saved.map((r) => ({
            text: `${r.name} — ${routeSummaryLine(r)}`,
            onPress: () => {
              const { followName } = putRouteOnMap(savedTripToTrack(r));
              router.setParams({ follow: followName, t: String(Date.now()) });
            },
          })),
          { text: 'Plan a new route', onPress: () => router.push('/plan') },
          { text: 'Cancel', style: 'cancel' as const },
        ]
      );
      return;
    }
    if (gpxTracks.length === 1) {
      startFollowTrack(gpxTracks[0]);
      return;
    }
    showDialog(
      'Follow which party route?',
      'Routes shared with this trip.',
      [
        { text: 'Cancel', style: 'cancel' as const },
        ...gpxTracks.map((track) => {
          const dist = routeDistanceM(track.coordinates);
          const elev = formatRouteElevation(routeElevationStats(track.elevations));
          const meta = elev
            ? `${formatTripDistance(dist)} · ${elev}`
            : formatTripDistance(dist);
          return {
            text: `${labelForTrack(track).slice(0, 22)} · ${meta}`,
            onPress: () => startFollowTrack(track),
          };
        }),
      ].slice(0, 8)
    );
  };
  const capturePlanStopsIfSparse = (pts: [number, number][]) => {
    if (pts.length >= 2 && pts.length <= 16) {
      planStopsRef.current = pts.map((p) => [p[0], p[1]] as [number, number]);
    } else if (pts.length < 2) {
      planStopsRef.current = null;
    }
  };

  const beginPlanRoute = () => {
    setPickerOpen(false);
    setPlaceType(null);
    setComposeAt(null);
    setComposeType(null);
    setRallyPendingMinutes(undefined);
    setLocateTarget(null);
    setSosFollowUserId(null);
    setPlanningRoute(true);
    planStopsRef.current = null;
    setPlanWaypoints([]);
    setPlanSelectedIndex(null);
    setPlanElevations(null);
  };

  const cancelPlanRoute = () => {
    setPlanningRoute(false);
    planStopsRef.current = null;
    setPlanWaypoints([]);
    setPlanSelectedIndex(null);
    setPlanElevations(null);
    setPlanElevLoading(false);
    setPlanSnapping(false);
  };

  const undoPlanWaypoint = () => {
    setPlanWaypoints((pts) => {
      const next = pts.slice(0, -1);
      capturePlanStopsIfSparse(next);
      return next;
    });
    setPlanSelectedIndex(null);
  };

  const deleteSelectedPlanWaypoint = () => {
    if (planSelectedIndex == null) return;
    setPlanWaypoints((pts) => {
      const next = pts.filter((_, i) => i !== planSelectedIndex);
      capturePlanStopsIfSparse(next);
      return next;
    });
    setPlanSelectedIndex(null);
  };

  const rematchPlanRoute = async (opts?: { quietIfShort?: boolean }) => {
    if (planWaypoints.length < 2) {
      if (!opts?.quietIfShort) {
        showDialog('Snap to paths', 'Tap at least two points first.');
      }
      return;
    }
    if (!hasMapboxToken()) {
      showDialog('Snap to paths', 'Needs a Mapbox token and a network connection.');
      return;
    }
    setPlanSnapping(true);
    try {
      const source =
        planStopsRef.current && planStopsRef.current.length >= 2
          ? planStopsRef.current
          : planWaypoints;
      capturePlanStopsIfSparse(source);
      const matched = await matchWalkingRoute(source);
      if (!matched) {
        showDialog(
          'Snap to paths',
          'Couldn’t match nearby paths. Check signal, or keep the straight taps.'
        );
        return;
      }
      planWaypointsRef.current = matched.coordinates;
      setPlanWaypoints(matched.coordinates);
      setPlanSelectedIndex(null);
      setPlanElevations(null);
      if (matched.rawPointCount > matched.coordinates.length + 5) {
        showDialog(
          'Snapped',
          `Kept ${matched.coordinates.length} editable waypoints (from ${matched.rawPointCount}). Tap a point to move or delete.`
        );
      }
    } finally {
      setPlanSnapping(false);
    }
  };

  const applyPlanSketch = (next: {
    coordinates: [number, number][];
    elevations?: (number | null)[] | null;
    controlPoints?: [number, number][] | null;
  }) => {
    planWaypointsRef.current = next.coordinates;
    setPlanWaypoints(next.coordinates);
    setPlanSelectedIndex(null);
    if (next.elevations && next.elevations.length === next.coordinates.length) {
      setPlanElevations(next.elevations);
    } else {
      setPlanElevations(null);
    }
    if (next.controlPoints && next.controlPoints.length >= 2) {
      planStopsRef.current = next.controlPoints.map(
        (p) => [p[0], p[1]] as [number, number]
      );
    } else {
      capturePlanStopsIfSparse(next.coordinates);
    }
  };

  const currentPlanSketch = () => ({
    coordinates: planWaypoints,
    elevations: planElevations,
    controlPoints: planStopsRef.current,
  });

  const closePlanLoop = async () => {
    if (planWaypoints.length < 2) return;
    if (isPlanLoopClosed(planWaypoints)) {
      showDialog('Close loop', 'Start and finish are already together.');
      return;
    }
    setPlanSnapping(true);
    try {
      applyPlanSketch(await closeLoopPlanSketch(currentPlanSketch()));
    } finally {
      setPlanSnapping(false);
    }
  };

  const openPlanShapeMenu = () => {
    if (planWaypoints.length < 2 || planSnapping) return;
    showDialog(
      'Shape route',
      'Reverse start and finish, return the same way, or close back to the start.',
      [
        {
          text: 'Reverse direction',
          onPress: () => applyPlanSketch(reversePlanSketch(currentPlanSketch())),
        },
        {
          text: 'Double back',
          onPress: () => applyPlanSketch(doubleBackPlanSketch(currentPlanSketch())),
        },
        { text: 'Close loop', onPress: () => void closePlanLoop() },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const togglePlanSnapToPaths = () => {
    const next = !snapToPaths;
    void setPlanSnapToPaths(next);
    if (next && planWaypoints.length >= 2) {
      void rematchPlanRoute({ quietIfShort: true });
    }
  };

  const finishPlan = () => {
    setPlanningRoute(false);
    planStopsRef.current = null;
    setPlanWaypoints([]);
    setPlanSelectedIndex(null);
    setPlanElevations(null);
    setPlanElevLoading(false);
  };

  const savePlanRoute = () => {
    if (planWaypoints.length < 2) {
      showDialog('Plan route', 'Tap at least two points on the map.');
      return;
    }
    void (async () => {
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const who = membership?.displayName?.trim() || 'Party';
      let elev =
        planElevations && planElevations.length === planWaypoints.length
          ? planElevations
          : null;
      if (!elev) elev = await lookupElevations(planWaypoints);
      const defaultName = `${who} · Planned · ${stamp}`;
      const track = trackFromCoordinates(
        planWaypoints,
        defaultName,
        elev ?? undefined,
        { controlPoints: planStopsRef.current ?? undefined }
      );
      if (!track) return;
      const distLabel = formatTripDistance(routeDistanceM(track.coordinates));
      const elevLabel = formatRouteElevation(routeElevationStats(track.elevations));
      const summary = elevLabel ? `${distLabel} · ${elevLabel}` : distLabel;
      setPlanNameModal({ track, summary, defaultName });
    })();
  };

  const offerPlanDestination = (track: GpxTrack, summary: string) => {
    showDialog(
      `Route · ${summary}`,
      `"${track.name}"\nShare with this party, keep it in My trips for later, or both.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save to my trips',
          onPress: () => {
            void saveTripFromTrack(track, { name: track.name }).then(() => {
              finishPlan();
              showDialog('Saved', `"${track.name}" · ${summary}`);
            });
          },
        },
        {
          text: 'Share with party',
          onPress: () => {
            addGpxTrack(track);
            finishPlan();
            showDialog('Shared with party', `"${track.name}" · ${summary}`, [
              { text: 'Later' },
              {
                text: 'Also save to my trips',
                onPress: () => {
                  void saveTripFromTrack(track, { name: track.name });
                },
              },
              {
                text: 'Follow now',
                onPress: () => {
                  const latest =
                    getState().gpxTracks.find((t) => t.name === track.name) ?? track;
                  startFollowTrack(latest);
                },
              },
            ]);
          },
        },
        {
          text: 'Share & save',
          onPress: () => {
            addGpxTrack(track);
            void saveTripFromTrack(track, { name: track.name });
            finishPlan();
            showDialog('Shared & saved', `"${track.name}" · ${summary}`, [
              { text: 'Later' },
              {
                text: 'Follow now',
                onPress: () => {
                  const latest =
                    getState().gpxTracks.find((t) => t.name === track.name) ?? track;
                  startFollowTrack(latest);
                },
              },
            ]);
          },
        },
      ]
    );
  };

  const confirmPlanName = (name: string) => {
    if (!planNameModal) return;
    const track = { ...planNameModal.track, name };
    const summary = planNameModal.summary;
    setPlanNameModal(null);
    offerPlanDestination(track, summary);
  };
  const openBuddy = (userId: string) => router.push(`/buddy/${userId}`);
  const focusedName =
    buddies.find((b) => b.membership.userId === focusUserId)?.membership.displayName ?? null;

  const startCompose = (type: MarkerType, at: { lat: number; lng: number }) => {
    setPickerOpen(false);
    setPlaceType(null);
    setComposeAt(at);
    setComposeType(type);
  };

  /** From the + menu: enter tap-to-place mode for this type. */
  const beginPlaceOnMap = (type: MarkerType) => {
    setPickerOpen(false);
    setRallyPendingMinutes(undefined);
    setPlaceType(type);
  };

  const placeAtMyLocation = () => {
    if (!placeType || !self) return;
    startCompose(placeType, { lat: self.lat, lng: self.lng });
  };

  const onPressMap = (lat: number, lng: number) => {
    if (rallyPendingMinutes !== undefined) {
      const minutes = rallyPendingMinutes;
      setRallyPendingMinutes(undefined);
      callRally({ lat, lng, minutes });
      return;
    }

    if (planningRoute) {
      if (planSnapping) return;
      const tap: [number, number] = [lng, lat];
      if (!snapToPaths) {
        if (planSelectedIndex != null) {
          setPlanWaypoints((pts) => {
            const next = pts.map((p, i) => (i === planSelectedIndex ? tap : p));
            capturePlanStopsIfSparse(next);
            return next;
          });
          return;
        }
        setPlanWaypoints((pts) => {
          const next = [...pts, tap];
          capturePlanStopsIfSparse(next);
          return next;
        });
        return;
      }
      planPlaceLock.current = planPlaceLock.current
        .then(async () => {
          const from = planWaypointsRef.current;
          const replaceIndex = planSelectedIndexRef.current;
          const replacing =
            replaceIndex != null && replaceIndex >= 0 && replaceIndex < from.length;
          const optimistic = replacing
            ? from.map((p, i) => (i === replaceIndex ? tap : p))
            : [...from, tap];
          planWaypointsRef.current = optimistic;
          setPlanWaypoints(optimistic);
          const next = await placeSnappedWaypoint(
            from,
            tap,
            replacing ? replaceIndex : undefined
          );
          planWaypointsRef.current = next;
          setPlanWaypoints(next);
          capturePlanStopsIfSparse(next);
        })
        .catch(() => {});
      return;
    }

    if (placeType) {
      startCompose(placeType, { lat, lng });
    }
  };

  const pickRallyWhere = (minutes: number | null) => {
    showDialog('Rally where?', 'Places a Meet-here pin and nudges the party in chat.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'My location',
        onPress: () => {
          if (!self) {
            showDialog('Rally', 'Waiting for a GPS fix.');
            return;
          }
          callRally({ lat: self.lat, lng: self.lng, minutes });
        },
      },
      {
        text: 'Tap the map',
        onPress: () => {
          setPlanningRoute(false);
          setPlaceType(null);
          setRallyPendingMinutes(minutes);
        },
      },
    ]);
  };

  const openRallyMenu = () => {
    setPickerOpen(false);
    showDialog('Call a rally', 'When should people regroup?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Now', onPress: () => pickRallyWhere(null) },
      { text: 'In 10 min', onPress: () => pickRallyWhere(10) },
      { text: 'In 20 min', onPress: () => pickRallyWhere(20) },
      { text: 'In 30 min', onPress: () => pickRallyWhere(30) },
    ]);
  };

  const navigateToRally = (rally = activeRally) => {
    if (!rally) return;
    setSosFollowUserId(null);
    setLocateTarget(null);
    setRallyFocus({ lat: rally.lat, lng: rally.lng, nonce: String(Date.now()) });
  };

  const openActiveRally = () => {
    if (!activeRally) return;
    showDialog(
      'Party rally',
      [
        activeRally.note,
        rallyMinsLeft != null
          ? rallyMinsLeft === 0
            ? 'Due now'
            : `About ${rallyMinsLeft} min left`
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
      [
        { text: 'Close', style: 'cancel' },
        {
          text: 'Navigate to rally',
          onPress: () => navigateToRally(activeRally),
        },
        {
          text: 'Open in Maps',
          onPress: () =>
            void openInMaps(activeRally.lat, activeRally.lng, activeRally.note ?? 'Rally'),
        },
      ]
    );
  };

  const confirmCompose = (result: MarkerComposerResult) => {
    if (!membership) return;
    const at = composeAt ?? (self ? { lat: self.lat, lng: self.lng } : null);
    if (!at) return;
    addMarker({
      userId: membership.userId,
      type: result.type,
      note: result.note,
      noteHidden: result.noteHidden,
      lat: at.lat,
      lng: at.lng,
      localImageUri: result.localImageUri,
      localImageMime: result.localImageMime,
      shareGlobally: result.shareGlobally,
    });
    setComposeType(null);
    setComposeAt(null);

    const title = MARKER_LABEL[result.type];
    const where = `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`;
    const shared = result.shareGlobally ? '\nAlso shared with nearby Trailmates users.' : '';
    showDialog(`${title} placed`, (result.note ? `${result.note}\n${where}` : where) + shared, [
      { text: 'OK' },
      {
        text: 'Open in Maps',
        onPress: () => void openInMaps(at.lat, at.lng, title),
      },
    ]);
  };

  const visibleNote = (marker: MapMarker): string | null => {
    if (!marker.note) return null;
    if (marker.noteHidden && marker.userId !== membership?.userId) return null;
    return marker.note;
  };

  const onPressMarker = (marker: MapMarker) => {
    const canRemove =
      marker.userId === membership?.userId ||
      membership?.role === 'owner' ||
      marker.id.startsWith('marker-');
    const title = MARKER_LABEL[marker.type];
    const note = visibleNote(marker);
    const bearing =
      self != null ? bearingDeg(self, { lat: marker.lat, lng: marker.lng }) : null;
    const dist = self != null ? formatDistance(distanceM(self, marker)) : null;

    const meta = [
      note,
      dist != null ? `${dist}${bearing != null ? ` · ${Math.round(bearing)}°` : ''}` : null,
      marker.noteHidden && marker.userId === membership?.userId ? '(Note hidden from party)' : null,
    ].filter(Boolean);
    const body = meta.length > 0 ? meta.join('\n') : 'Party marker.';

    const isLiveRallyPhoto =
      marker.type === 'meet_here' &&
      marker.rallyAt != null &&
      marker.rallyAt > Date.now() - 2 * 60_000;

    const actions: PhotoLightboxAction[] = [];
    if (isLiveRallyPhoto) {
      actions.push({
        label: 'Navigate to rally',
        onPress: () => navigateToRally(marker),
      });
    }
    actions.push({
      label: 'Open in Maps',
      onPress: () => void openInMaps(marker.lat, marker.lng, title),
    });
    if (canRemove) {
      actions.push({
        label: 'Remove pin',
        destructive: true,
        onPress: () => deleteMarker(marker.id),
      });
    }

    if (marker.imageUrl) {
      setPhotoView({
        uri: marker.imageUrl,
        title: isLiveRallyPhoto ? 'Party rally' : title,
        caption: body,
        actions,
      });
      return;
    }

    const buttons: {
      text: string;
      style?: 'cancel' | 'destructive' | 'default';
      onPress?: () => void;
    }[] = [{ text: 'Close', style: 'cancel' }];

    const isLiveRally =
      marker.type === 'meet_here' &&
      marker.rallyAt != null &&
      marker.rallyAt > Date.now() - 2 * 60_000;

    if (isLiveRally) {
      buttons.push({
        text: 'Navigate to rally',
        onPress: () => navigateToRally(marker),
      });
    }

    buttons.push({
      text: 'Open in Maps',
      onPress: () => void openInMaps(marker.lat, marker.lng, title),
    });

    if (canRemove) {
      buttons.push({
        text: 'Remove',
        style: 'destructive',
        onPress: () => deleteMarker(marker.id),
      });
    }

    showDialog(isLiveRally ? 'Party rally' : title, body, buttons);
  };

  const onPressCommunityMarker = (marker: CommunityMarker) => {
    const canRemove = marker.userId === membership?.userId || marker.id.startsWith('community-');
    const title = `Community · ${MARKER_LABEL[marker.type]}`;
    const dist = self != null ? formatDistance(distanceM(self, marker)) : null;
    const body = [marker.note, dist, 'Visible to nearby Trailmates users.']
      .filter(Boolean)
      .join('\n');

    const actions: PhotoLightboxAction[] = [
      {
        label: 'Open in Maps',
        onPress: () => void openInMaps(marker.lat, marker.lng, title),
      },
    ];
    if (canRemove) {
      actions.push({
        label: 'Remove pin',
        destructive: true,
        onPress: () => deleteCommunityMarker(marker.id),
      });
    }

    if (marker.imageUrl) {
      setPhotoView({
        uri: marker.imageUrl,
        title,
        caption: body,
        actions,
      });
      return;
    }

    const buttons: {
      text: string;
      style?: 'cancel' | 'destructive' | 'default';
      onPress?: () => void;
    }[] = [
      { text: 'Close', style: 'cancel' },
      {
        text: 'Open in Maps',
        onPress: () => void openInMaps(marker.lat, marker.lng, title),
      },
    ];
    if (canRemove) {
      buttons.push({
        text: 'Remove',
        style: 'destructive',
        onPress: () => deleteCommunityMarker(marker.id),
      });
    }
    showDialog(title, body, buttons);
  };

  const showLegendDetails = () => {
    showDialog(
      'Map details',
      mapLegendDetails({
        nearbyCount,
        furthestM: furthest.dist,
        furthestName: furthest.name,
        lat: self?.lat,
        lng: self?.lng,
        weatherLine,
        onTrip,
      })
    );
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      headerShown: !following,
      headerTitleAlign: 'left',
      headerTitleContainerStyle: { flex: 1, maxWidth: '100%', marginLeft: 0 },
      headerLeft: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to start"
          onPress={goToStart}
          style={styles.headerHome}
        >
          <Ionicons name="home-outline" size={22} color={colors.text} />
        </Pressable>
      ),
      headerTitle: () => (
        <View style={styles.headerTitleRow}>
          <Text style={styles.headerTitle}>Map</Text>
          <MapHeaderStatus
            nearbyCount={nearbyCount}
            partyLabel={onTrip ? null : 'No trip'}
            weatherShort={weatherShort}
            weatherIcon={weatherIconName}
            weatherAlertLevel={
              weatherAlert && weatherAlert.level !== 'none' ? weatherAlert.level : null
            }
            onPressDetails={showLegendDetails}
            onPressAlert={
              weatherAlert && weatherAlert.level !== 'none'
                ? () => showDialog(weatherAlert.title, weatherAlert.detail, [{ text: 'OK' }])
                : undefined
            }
          />
        </View>
      ),
    });
    const parent = navigation.getParent();
    parent?.setOptions({
      tabBarStyle: following
        ? { display: 'none' }
        : { backgroundColor: colors.surface, borderTopColor: colors.line },
    });
    return () => {
      parent?.setOptions({
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
      });
    };
  }, [
    navigation,
    goToStart,
    nearbyCount,
    weatherShort,
    weatherIconName,
    weatherAlert,
    furthest.dist,
    furthest.name,
    self?.lat,
    self?.lng,
    weatherLine,
    following,
    onTrip,
  ]);

  const onOfflinePress = () => {
    if (!offline.supported) {
      showDialog('Offline maps', 'Map packs need the native Trailmates app (not the web demo).');
      return;
    }
    if (!offline.hasToken) {
      showDialog('Offline maps', 'Set EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN first.');
      return;
    }
    if (offline.state === 'downloading') return;
    if (offline.state === 'complete') {
      showDialog('Offline map', 'Delete the downloaded pack for this trip?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void remove() },
      ]);
      return;
    }
    const points = offlinePoints();
    if (points.length === 0) {
      showDialog('Offline maps', 'Wait for a GPS fix before downloading a region.');
      return;
    }
    void download(points).catch((e) => {
      showDialog('Offline maps', e instanceof Error ? e.message : 'Download failed');
    });
  };

  /** Where people are now, plus every route on the map: the area worth keeping offline. */
  const offlinePoints = () => {
    const points = [
      ...(self ? [{ lat: self.lat, lng: self.lng }] : []),
      ...buddies.filter((b) => b.position).map((b) => ({ lat: b.position!.lat, lng: b.position!.lng })),
    ];
    for (const track of gpxTracks) {
      // A sample is enough to find the corners of the route.
      const step = Math.max(1, Math.floor(track.coordinates.length / 60));
      for (let i = 0; i < track.coordinates.length; i += step) {
        const [lng, lat] = track.coordinates[i];
        points.push({ lat, lng });
      }
    }
    return points;
  };

  // Starting to follow a route with no offline map yet: offer it once, while
  // there is still signal to download it.
  const offlineOfferedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!navTrackId || offlineOfferedFor.current === navTrackId) return;
    if (!offline.supported || !offline.hasToken) return;
    if (offline.state === 'complete' || offline.state === 'downloading') return;
    offlineOfferedFor.current = navTrackId;
    showDialog(
      'Download the map for this route?',
      'Signal often drops on the hill. With the map downloaded, the route and your position still show.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Download',
          onPress: () => {
            const points = offlinePoints();
            if (points.length === 0) return;
            void download(points).catch((e) => {
              showDialog('Offline maps', e instanceof Error ? e.message : 'Download failed');
            });
          },
        },
      ]
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navTrackId, offline.supported, offline.hasToken, offline.state]);

  const openStatusMenu = () => {
    showDialog(
      'Your status',
      'Shared with the party in chat.',
      STATUS_OPTIONS.map(({ status, label }) => ({
        text: membership?.status === status || (status == null && !membership?.status) ? `✓ ${label}` : label,
        onPress: () => setMemberStatus(status),
        style: status == null ? ('cancel' as const) : ('default' as const),
      }))
    );
  };

  const showMyPosition = () => {
    if (!self) {
      showDialog('Your position', 'No GPS fix yet. Give it a moment under open sky.');
      return;
    }
    const grid = osGridRefFor(self.lat, self.lng, 8);
    const latLng = `${self.lat.toFixed(5)}, ${self.lng.toFixed(5)}`;
    const lines = [
      grid ? `OS grid reference: ${grid}` : null,
      `Latitude, longitude: ${latLng}`,
      self.altitude != null ? `Height: ${Math.round(self.altitude)} m` : null,
      self.accuracy != null ? `Accurate to about ${Math.round(self.accuracy)} m` : null,
    ].filter(Boolean) as string[];
    const shareText = [
      grid ? `I'm at OS grid ref ${grid}` : `I'm at ${latLng}`,
      grid ? `(${latLng})` : null,
      `https://maps.google.com/?q=${self.lat.toFixed(5)},${self.lng.toFixed(5)}`,
    ]
      .filter(Boolean)
      .join('\n');
    showDialog('Your position', lines.join('\n'), [
      {
        text: grid ? 'Copy grid reference' : 'Copy coordinates',
        onPress: () => void Clipboard.setStringAsync(grid ?? latLng),
      },
      { text: 'Share my position', onPress: () => void Share.share({ message: shareText }) },
      { text: 'Close', style: 'cancel' as const },
    ]);
  };

  const openTools = () => {
    setPickerOpen(false);
    const offlineText =
      offline.state === 'downloading'
        ? `Offline map ${offline.percentage}%…`
        : offline.state === 'complete'
          ? 'Offline map ready'
          : offline.state === 'error'
            ? 'Offline map failed — retry'
            : 'Download offline map';

    showDialog('Map tools', undefined, [
      ...(onTrip
        ? [
            {
              text: membership?.status
                ? `My status: ${STATUS_LABEL[membership.status]}`
                : 'Set my status (resting, at camp…)',
              onPress: openStatusMenu,
            },
            { text: 'Call everyone to a meeting point', onPress: openRallyMenu },
          ]
        : []),
      navTrackId
        ? { text: 'Stop following the route', onPress: stopFollow }
        : {
            text: gpxTracks.length > 0 ? `Follow a route (${gpxTracks.length} on this map)` : 'Follow a route',
            onPress: openFollowRoute,
          },
      { text: 'Plan a route', onPress: () => router.push('/plan') },
      ...(navTrack
        ? [
            {
              text: 'Send this route to Garmin',
              onPress: () =>
                promptSendRouteToGarmin({
                  name: navTrack.name,
                  coordinates: navTrack.coordinates,
                  elevations: navTrack.elevations,
                }),
            },
          ]
        : []),
      { text: 'My position and grid reference', onPress: showMyPosition },
      { text: offlineText, onPress: onOfflinePress },
      { text: 'Map layers', onPress: openMapLayersMenu },
      // A pretend signal switch, for the demo party only.
      ...(hasSupabaseConfig()
        ? []
        : [
            {
              text: isOnline ? 'Go offline (demo)' : `Back online · ${queuedWrites} queued`,
              onPress: () => setOnline(!isOnline),
            },
          ]),
      { text: 'Back to the home screen', onPress: goToStart },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const showOfflineProgress = offline.state === 'downloading' || offline.state === 'error';

  return (
    <View style={styles.root}>
      <NameTripModal
        visible={planNameModal != null}
        title="Name this route"
        message={planNameModal ? planNameModal.summary : undefined}
        initialName={planNameModal?.defaultName ?? ''}
        confirmLabel="Continue"
        onCancel={() => setPlanNameModal(null)}
        onConfirm={confirmPlanName}
      />
      <PartyMap
        self={mapSelf}
        buddies={buddies}
        markers={markers}
        communityMarkers={communityMarkers}
        trails={trails}
        gpxTracks={gpxTracks}
        activeGpxTrackId={navTrackId}
        draftRoute={planningRoute ? planWaypoints : undefined}
        selectedDraftIndex={planningRoute ? planSelectedIndex : null}
        onPressDraftWaypoint={
          planningRoute
            ? (index) => setPlanSelectedIndex((cur) => (cur === index ? null : index))
            : undefined
        }
        lockCamera={planningRoute}
        followSelf={followSelfNow}
        followHeading={followHeading}
        onUserPan={onUserPan}
        focusUserId={
          planningRoute || rallyFocus || followSelfNow ? null : mapFocusUserId
        }
        focusNonce={
          planningRoute
            ? null
            : rallyFocus
              ? rallyFocus.nonce
              : mapFocusNonce
        }
        focusCoord={planningRoute ? null : rallyFocus}
        sosUserId={planningRoute ? null : activeSos?.userId ?? null}
        selfAvatarUrl={membership?.avatarUrl}
        selfDisplayName={membership?.displayName}
        onPressBuddy={openBuddy}
        onPressMarker={onPressMarker}
        onPressCommunityMarker={onPressCommunityMarker}
        onPressMap={
          rallyPendingMinutes !== undefined || planningRoute || placeType
            ? onPressMap
            : undefined
        }
        snapDraftTaps={planningRoute && snapToPaths}
        style={StyleSheet.absoluteFill}
        size={tiled ? undefined : 360}
      />

      <View pointerEvents="box-none" style={styles.overlay}>
        <View
          pointerEvents="box-none"
          style={[styles.topChrome, following && styles.topChromeNav]}
        >
          {activeSos ? (
            <MapSosBanner
              name={sosNameFor(activeSos.userId)}
              isSelf={activeSos.userId === sosSelfId}
              delivery={activeSos.delivery}
              canAcknowledge={
                activeSos.userId !== sosSelfId &&
                !acksFor(activeSos.id).some((a) => a.userId === sosSelfId)
              }
              onNavigate={() => {
                const uid = activeSos.userId;
                const buddy = buddies.find((b) => b.membership.userId === uid);
                const lat = buddy?.position?.lat ?? activeSos.lat;
                const lng = buddy?.position?.lng ?? activeSos.lng;
                setRallyFocus(null);
                setSosFollowUserId(uid);
                setLocateTarget({ userId: uid, nonce: String(Date.now()) });
                if (lat != null && lng != null) {
                  showDialog(
                    `Navigate to ${sosNameFor(uid)}`,
                    'Map will keep centering on them. Open phone maps for turn-by-turn if you need it.',
                    [
                      { text: 'Stay on map' },
                      {
                        text: 'Open Maps',
                        onPress: () =>
                          void openInMaps(lat, lng, `SOS · ${sosNameFor(uid)}`),
                      },
                    ]
                  );
                }
              }}
              onCompass={() => router.push(`/buddy/${activeSos.userId}`)}
              onAcknowledge={() => acknowledge(activeSos.id)}
              onOpenAlerts={() => router.push('/(tabs)/profile')}
            />
          ) : null}

          {/* Quieter than an SOS, and hidden behind one. */}
          {!activeSos ? (
            <GroupWatchBanner
              notices={groupNotices}
              onShowUser={(userId) => {
                setRallyFocus(null);
                setLocateTarget({ userId, nonce: String(Date.now()) });
              }}
            />
          ) : null}

          {!activeSos && activeRally && rallyMinsLeft != null ? (
            <MapRallyBanner
              title="Party rally"
              detail={[
                activeRally.note,
                rallyMinsLeft === 0 ? 'Due now' : `About ${rallyMinsLeft} min left`,
              ]
                .filter(Boolean)
                .join(' · ')}
              onNavigate={() => navigateToRally(activeRally)}
              onOpenMaps={() =>
                void openInMaps(
                  activeRally.lat,
                  activeRally.lng,
                  activeRally.note ?? 'Rally'
                )
              }
              onDismiss={openActiveRally}
            />
          ) : null}

          {navTrack && gpxNav ? (
            <View style={styles.navChrome}>
              <GpxNavHud
                trackName={labelForTrack(navTrack)}
                offCourseM={gpxNav.offCourseM}
                onRoute={gpxNav.onRoute}
                guidanceBearingDeg={gpxNav.guidanceBearingDeg}
                deviceHeading={deviceHeading ?? self?.heading ?? null}
                gpsAccuracyM={self?.accuracy ?? null}
                targetKind={gpxNav.targetKind}
                cue={gpxNav.cue}
                wrongTurn={gpxNav.wrongTurn}
                waypointProgress={
                  gpxNav.nextWaypoint
                    ? gpxNav.nextWaypoint.kind === 'finish'
                      ? 'Finish'
                      : gpxNav.nextWaypoint.kind === 'start'
                        ? 'Start'
                        : `Waypoint ${gpxNav.nextWaypoint.label} of ${gpxNav.waypointCount}`
                    : null
                }
                onStop={stopFollow}
                padTop={insets.top}
              />
              <NavDashboard
                elapsedMs={navElapsedMs}
                distanceM={navWalkDistanceM}
                elevationGainM={navWalkGainM}
                currentAltitudeM={self?.altitude ?? null}
                remainingLabel={navProgressLabel}
                remainingDistanceLabel={
                  gpxNav.remainingM >= 5 ? formatDistance(gpxNav.remainingM) : null
                }
                remainingAscentLabel={navRemainingAscentLabel}
                currentSpeedMps={self?.speed ?? null}
                paused={navPaused}
                expanded={elevExpanded}
                planned={navPlannedProfile}
                recorded={navRecordedProfile}
                cursorDistM={gpxNav.alongTrackM}
                onTogglePause={toggleNavPause}
                onToggleExpanded={() => setElevExpanded((v) => !v)}
                onStop={stopFollow}
              />
            </View>
          ) : null}

          <View pointerEvents="box-none" style={styles.alertRow}>
            {rallyPendingMinutes !== undefined ? (
              <View style={[styles.placeBanner, styles.chipOk]}>
                <Text style={styles.placeBannerText}>
                  Tap the map to place the rally
                  {rallyPendingMinutes == null
                    ? ' (now)'
                    : ` (in ${rallyPendingMinutes} min)`}
                </Text>
                <View style={styles.placeActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRallyPendingMinutes(undefined)}
                    style={styles.placeAction}
                  >
                    <Text style={styles.placeActionText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {activeSos && activeRally && rallyMinsLeft != null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open rally options"
                onPress={openActiveRally}
                style={[styles.chip, styles.chipRally]}
              >
                <Text style={styles.chipText}>
                  {rallyMinsLeft === 0 ? 'Rally · due now' : `Rally · ${rallyMinsLeft} min`}
                </Text>
              </Pressable>
            ) : null}
            {placeType ? (
              <View style={[styles.placeBanner, styles.chipOk]}>
                <Text style={styles.placeBannerText}>
                  Tap the map to place {MARKER_LABEL[placeType]}
                </Text>
                <View style={styles.placeActions}>
                  {self ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={placeAtMyLocation}
                      style={styles.placeAction}
                    >
                      <Text style={styles.placeActionText}>My location</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setPlaceType(null)}
                    style={styles.placeAction}
                  >
                    <Text style={styles.placeActionText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {focusedName ? (
              <View style={styles.chip}>
                <Text style={styles.chipText}>Showing {focusedName}</Text>
              </View>
            ) : null}
            {!onTrip && !following ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Not on a trip. Start or join."
                onPress={() => router.replace('/onboarding')}
                style={[styles.chip, styles.chipOk]}
              >
                <Text style={styles.chipText}>Not on a trip</Text>
              </Pressable>
            ) : null}
            {!isSharing && onTrip ? (
              <View style={[styles.chip, styles.chipWarn]}>
                <Text style={styles.chipText}>Sharing paused</Text>
              </View>
            ) : null}
            {expeditionMode && isSharing && !following ? (
              <View style={[styles.chip, styles.chipWarn]}>
                <Text style={styles.chipText}>Expedition · low power GPS</Text>
              </View>
            ) : null}
            {!isOnline ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setOnline(true)}
                style={[styles.chip, styles.chipWarn]}
              >
                <Text style={styles.chipText}>
                  Offline · {queuedWrites} waiting
                </Text>
              </Pressable>
            ) : null}
            {showOfflineProgress ? (
              <Pressable
                accessibilityRole="button"
                onPress={onOfflinePress}
                style={[styles.chip, offline.state === 'error' ? styles.chipWarn : styles.chipOk]}
              >
                <Text style={styles.chipText}>
                  {offline.state === 'downloading'
                    ? `Map pack ${offline.percentage}%`
                    : 'Map pack failed'}
                </Text>
              </Pressable>
            ) : null}
            {membership?.status && !following && onTrip ? (
              <Pressable
                accessibilityRole="button"
                onPress={openStatusMenu}
                style={[styles.chip, styles.chipOk]}
              >
                <Text style={styles.chipText}>{STATUS_LABEL[membership.status]}</Text>
              </Pressable>
            ) : null}
          </View>

          <MapMessageToast />
          <MapMarkerToast onOpen={onPressMarker} />
        </View>

        {planningRoute ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.planDock,
              { paddingBottom: insets.bottom + space.md },
            ]}
          >
            <ScrollView
              style={{ maxHeight: Math.min(windowHeight * 0.42, windowHeight - 200) }}
              contentContainerStyle={styles.planBannerScroll}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator
            >
              <View style={[styles.placeBanner, styles.chipOk]}>
                <View style={styles.planBannerHead}>
                  <Text style={[styles.placeBannerText, styles.planBannerText]}>
                    {[
                      planSelectedIndex != null
                        ? `Waypoint ${planSelectedIndex + 1}`
                        : 'Plan route',
                      `${planWaypoints.length} pts`,
                      planDistanceM > 0 ? formatTripDistance(planDistanceM) : null,
                      planElevLabel ?? (planElevLoading ? 'elev…' : null),
                      planSnapping ? 'snapping…' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="How to plan a route"
                    onPress={() =>
                      showDialog(
                        'Plan route',
                        [
                          'Tap the map to add a waypoint. Tap a pin to select it, then tap the map to move it or use Delete.',
                          'Shape: reverse direction, double back the same way, or close a loop to the start.',
                          snapToPaths
                            ? 'Snap is on: taps land on nearby paths. Turn Snap off for exact placement. Refit rematches the whole line.'
                            : 'Freehand: taps land where you tap. Turn Snap on to follow paths.',
                        ].join('\n\n')
                      )
                    }
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.planHelpBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons name="help-circle-outline" size={20} color={colors.textSoft} />
                  </Pressable>
                </View>
                {planElevProfile.length > 1 ? (
                  <View
                    style={styles.planChart}
                    onLayout={(e) => setPlanChartWidth(e.nativeEvent.layout.width)}
                  >
                    {planChartWidth > 0 ? (
                      <ElevationChart
                        planned={planElevProfile}
                        width={planChartWidth}
                        height={52}
                      />
                    ) : null}
                  </View>
                ) : null}
                <View style={styles.placeActions}>
                  {planSelectedIndex != null ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        onPress={deleteSelectedPlanWaypoint}
                        disabled={planSnapping}
                        style={[styles.placeAction, planSnapping && styles.fabDisabled]}
                      >
                        <Text style={styles.placeActionText}>Delete</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setPlanSelectedIndex(null)}
                        style={styles.placeAction}
                      >
                        <Text style={styles.placeActionText}>Done</Text>
                      </Pressable>
                    </>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={undoPlanWaypoint}
                      disabled={planWaypoints.length === 0 || planSnapping}
                      style={[
                        styles.placeAction,
                        (planWaypoints.length === 0 || planSnapping) && styles.fabDisabled,
                      ]}
                    >
                      <Text style={styles.placeActionText}>Undo</Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: snapToPaths }}
                    accessibilityLabel={snapToPaths ? 'Snap to paths on' : 'Snap to paths off'}
                    onPress={togglePlanSnapToPaths}
                    disabled={planSnapping}
                    style={[
                      styles.placeAction,
                      snapToPaths && styles.fabNavActive,
                      planSnapping && styles.fabDisabled,
                    ]}
                  >
                    <Text style={styles.placeActionText}>{snapToPaths ? 'Snap on' : 'Free'}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void rematchPlanRoute()}
                    disabled={planWaypoints.length < 2 || planSnapping}
                    style={[
                      styles.placeAction,
                      (planWaypoints.length < 2 || planSnapping) && styles.fabDisabled,
                    ]}
                  >
                    <Text style={styles.placeActionText}>Refit</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Shape route"
                    onPress={openPlanShapeMenu}
                    disabled={planWaypoints.length < 2 || planSnapping}
                    style={[
                      styles.placeAction,
                      (planWaypoints.length < 2 || planSnapping) && styles.fabDisabled,
                    ]}
                  >
                    <Text style={styles.placeActionText}>Shape</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={savePlanRoute}
                    disabled={planWaypoints.length < 2 || planSnapping}
                    style={[
                      styles.placeAction,
                      (planWaypoints.length < 2 || planSnapping) && styles.fabDisabled,
                    ]}
                  >
                    <Text style={styles.placeActionText}>Save</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={cancelPlanRoute}
                    style={styles.placeAction}
                  >
                    <Text style={styles.placeActionText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            </ScrollView>
          </View>
        ) : null}

        {!activeSos && onTrip && !planningRoute ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.sosFabSlot,
              { bottom: insets.bottom + space.xl },
            ]}
          >
            <SOSButton variant="fab" onTrigger={() => raise()} />
          </View>
        ) : null}

        <View
          pointerEvents="box-none"
          style={[
            styles.fabStack,
            planningRoute
              ? { top: space.sm }
              : { bottom: insets.bottom + space.xl },
          ]}
        >
          {pickerOpen ? (
            <View style={styles.picker}>
              <Text style={styles.pickerHint}>
                Choose a type, then tap the map or use My location
              </Text>
              {MARKER_TYPES.map(({ type, label }) => (
                <Pressable
                  key={type}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${label} marker`}
                  onPress={() => beginPlaceOnMap(type)}
                  style={({ pressed }) => [styles.pickerRow, pressed && styles.pressed]}
                >
                  <Text style={styles.pickerLabel}>{label}</Text>
                  <MarkerIcon type={type} size={32} />
                </Pressable>
              ))}
            </View>
          ) : null}

          {!following && !planningRoute ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={navTrackId ? 'Stop following the route' : 'Follow a route'}
            onPress={() => {
              if (navTrackId) stopFollow();
              else openFollowRoute();
            }}
            style={({ pressed }) => [
              styles.fabSecondary,
              navTrackId ? styles.fabNavActive : null,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={navTrackId ? 'navigate' : 'navigate-outline'}
              size={22}
              color={navTrackId ? colors.accent : colors.text}
            />
            <Text style={styles.fabCaption}>{navTrackId ? 'Stop' : 'Follow'}</Text>
          </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Center on my location"
            onPress={centerOnMe}
            disabled={!self}
            style={({ pressed }) => [
              styles.fabSecondary,
              !self && styles.fabDisabled,
              (following || mapStyle.terrain3d) && !followCamera ? styles.fabNavActive : null,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="locate" size={22} color={colors.text} />
            <Text style={styles.fabCaption}>Me</Text>
          </Pressable>

          {/* 3D lives inside Layers: one fewer button over the map. */}
          <MapLayersButton caption="Layers" />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Map tools"
            onPress={openTools}
            style={({ pressed }) => [styles.fabSecondary, pressed && styles.pressed]}
          >
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
            <Text style={styles.fabCaption}>More</Text>
          </Pressable>

          {!following && !planningRoute ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pickerOpen ? 'Close marker menu' : 'Add marker'}
            onPress={() => {
              if (pickerOpen) {
                setPickerOpen(false);
                setComposeAt(null);
                return;
              }
              setPlanningRoute(false);
              setPlanWaypoints([]);
              setPlanSelectedIndex(null);
              setPlaceType(null);
              setComposeAt(null);
              setPickerOpen(true);
            }}
            style={({ pressed }) => [
              styles.fab,
              pickerOpen && styles.fabOpen,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={pickerOpen ? 'close' : 'add'}
              size={26}
              color={pickerOpen ? colors.text : colors.ground}
            />
            <Text style={[styles.fabCaption, !pickerOpen && styles.fabCaptionOnAccent]}>
              {pickerOpen ? 'Close' : 'Add pin'}
            </Text>
          </Pressable>
          ) : null}
        </View>
      </View>

      <MarkerComposer
        type={composeType}
        visible={composeType != null}
        onCancel={() => {
          setComposeType(null);
          setComposeAt(null);
          setPlaceType(null);
        }}
        onConfirm={confirmCompose}
      />

      <PhotoLightbox
        visible={photoView != null}
        uri={photoView?.uri ?? null}
        title={photoView?.title}
        caption={photoView?.caption}
        actions={photoView?.actions}
        onClose={() => setPhotoView(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'space-between' },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    maxWidth: '100%',
  },
  headerTitle: {
    color: colors.text,
    ...type.title,
    includeFontPadding: false,
  },
  headerHome: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    marginLeft: space.xs,
  },
  topChrome: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.sm,
    alignItems: 'center',
  },
  topChromeNav: {
    paddingHorizontal: 0,
    paddingTop: 0,
    gap: 0,
    alignItems: 'stretch',
  },
  navChrome: {
    alignSelf: 'stretch',
  },
  alertRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    justifyContent: 'center',
    maxWidth: '96%',
  },
  chip: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 32,
    justifyContent: 'center',
  },
  chipOk: { backgroundColor: colors.accentSoft },
  chipWarn: { backgroundColor: '#2A2110' },
  chipRally: { backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.danger },
  chipText: { color: colors.text, ...type.caption, includeFontPadding: false },
  placeBanner: {
    width: '100%',
    maxWidth: 360,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
    alignItems: 'center',
  },
  planDock: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: 0,
    alignItems: 'center',
  },
  planBannerScroll: { flexGrow: 0, alignItems: 'center' },
  placeBannerText: { color: colors.text, ...type.label, textAlign: 'center' },
  planBannerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: space.xs,
  },
  planBannerText: { flex: 1, textAlign: 'left' },
  planHelpBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planChart: { alignSelf: 'stretch', minHeight: 52 },
  placeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
  placeAction: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
  },
  placeActionText: { color: colors.text, ...type.caption },
  fabStack: { position: 'absolute', right: space.lg, alignItems: 'flex-end', gap: space.sm },
  sosFabSlot: { position: 'absolute', left: space.lg, alignItems: 'flex-start' },
  fab: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** Every map button says what it is: icons alone were guesswork. */
  fabCaption: {
    color: colors.textSoft,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  fabCaptionOnAccent: { color: colors.ground },
  fabSecondary: {
    width: 56,
    height: 54,
    borderRadius: 16,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabDisabled: { opacity: 0.4 },
  fabNavActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  fabOpen: { backgroundColor: colors.surfaceRaised },
  pressed: { opacity: 0.75 },
  picker: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.lg,
    padding: space.sm,
    gap: space.xs,
    minWidth: 180,
  },
  pickerHint: {
    color: colors.textFaint,
    ...type.caption,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    maxWidth: 200,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    gap: space.md,
  },
  pickerLabel: { color: colors.text, ...type.label, flex: 1 },
});
