import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, Image } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Mapbox, {
  Atmosphere,
  BackgroundLayer,
  Camera,
  FillLayer,
  HillshadeLayer,
  LineLayer,
  MapView,
  MarkerView,
  PointAnnotation,
  RasterDemSource,
  ShapeSource,
  SkyLayer,
  SymbolLayer,
  Terrain,
  VectorSource,
} from '@rnmapbox/maps';

import { MarkerIcon } from '@/components/PartyMap/MarkerIcon';
import { NavPuck } from '@/components/PartyMap/NavPuck';
import { InspectCameraPad } from '@/components/PartyMap/InspectCameraPad';
import { distanceM } from '@/lib/bearing';
import { initials } from '@/lib/format';
import { memberStatusLabel } from '@/lib/memberStatus';
import { PIN_RING_COLOR, pinLabel, pinRing } from '@/lib/pinLabel';
import { getLastKnownFixSync } from '@/lib/lastKnownLocation';
import { getMapboxToken } from '@/lib/mapbox';
import { memberIndex } from '@/lib/mockData';
import {
  MAPBOX_DEM_URL,
  TERRAIN_EXAGGERATION,
  FOLLOW_ZOOM_2D,
  TERRAIN_ZOOM,
  TERRAIN_ZOOM_MAX,
  TERRAIN_ZOOM_MIN,
  INSPECT_PITCH,
  clampInspectPitch,
  clampInspectZoom,
  clampTerrainZoom,
  styleURLFor,
  terrainLookAt,
  wrapHeading,
} from '@/lib/mapStyle';
import { extractNavWaypoints } from '@/lib/gpxNav';
import { snapPointToPathFeatures, type PathFeature } from '@/lib/mapMatch';
import {
  PATH_FILTER,
  PATH_LAYER_LINE,
  PATH_LINE_DASHARRAY,
  PATH_LINE_WIDTH,
  PATH_MIN_ZOOM,
  PATH_SOURCE_ID,
  PATH_SOURCE_LAYER,
  PATH_SOURCE_URL,
} from '@/lib/pathOverlay';
import {
  CONTOUR_INDEX_COLOR,
  CONTOUR_INDEX_FILTER,
  CONTOUR_INDEX_WIDTH,
  CONTOUR_LABEL_COLOR,
  CONTOUR_LABEL_HALO,
  CONTOUR_MINOR_COLOR,
  CONTOUR_MINOR_FILTER,
  CONTOUR_MINOR_WIDTH,
  LANDCOVER_FILL_COLOR,
  TOPO_CONTOUR_BELOW,
  TOPO_CONTOUR_INDEX,
  TOPO_CONTOUR_LABEL,
  TOPO_CONTOUR_MIN_ZOOM,
  TOPO_CONTOUR_MINOR,
  TOPO_LABEL_BELOW,
  TOPO_LABEL_MIN_ZOOM,
  TOPO_SOURCE_ID,
  TOPO_SOURCE_URL,
} from '@/lib/topoOverlay';
import {
  TRAILMATES_CONTOUR_COLOR,
  TRAILMATES_CONTOUR_OPACITY,
  TRAILMATES_CONTOUR_WIDTH,
  TRAILMATES_HILLSHADE_COLOR,
  TRAILMATES_LANDCOVER_OPACITY,
  TRAILMATES_MUTE_PATH_LAYERS,
  TRAILMATES_PAPER,
} from '@/lib/trailmatesStyle';
import { colors, pinColor } from '@/lib/theme';
import type { PartyMapProps } from './RelativeMap';

const ZOOM_STEP = 0.7;

const token = getMapboxToken();
if (token) {
  Mapbox.setAccessToken(token);
}

function routeLineStyle(active: boolean) {
  return {
    lineColor: active ? colors.routeFollow : colors.routeIdle,
    lineWidth: active ? 5 : 3.5,
    lineOpacity: active ? 0.98 : 0.88,
    lineCap: 'round' as const,
    lineJoin: 'round' as const,
  };
}

function routeCasingStyle(active: boolean) {
  return {
    lineColor: colors.routeCasing,
    lineWidth: active ? 9 : 7,
    lineOpacity: 0.9,
    lineCap: 'round' as const,
    lineJoin: 'round' as const,
  };
}

const SNAP_TAP_PAD_PX = 36;

async function snapDraftTapOnMap(
  map: MapView | null,
  lng: number,
  lat: number,
  screenX?: number,
  screenY?: number
): Promise<[number, number]> {
  const tap: [number, number] = [lng, lat];
  if (!map) return tap;
  try {
    let x = screenX;
    let y = screenY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      const point = await map.getPointInView([lng, lat]);
      x = point[0];
      y = point[1];
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || x == null || y == null) return tap;
    const pad = SNAP_TAP_PAD_PX;
    const left = Math.max(0, x - pad);
    const top = Math.max(0, y - pad);
    const right = x + pad;
    const bottom = y + pad;
    if (!(right > left) || !(bottom > top)) return tap;
    const rect: [number, number, number, number] = [top, left, bottom, right];
    let collection = await map.queryRenderedFeaturesInRect(rect);
    let features = collection?.features ?? [];
    if (features.length === 0) {
      collection = await map.queryRenderedFeaturesAtPoint([x, y]);
      features = collection?.features ?? [];
    }
    const snapped = snapPointToPathFeatures(tap, features as PathFeature[]);
    return snapped ?? tap;
  } catch {
    return tap;
  }
}

function lineCoords(raw: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const c of raw) {
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = out[out.length - 1];
    if (prev && prev[0] === c[0] && prev[1] === c[1]) continue;
    out.push([c[0], c[1]]);
  }
  return out;
}

/** MarkerView is expensive on Android; keep a handful of tappable pins. */
function pinIndices(length: number, selected: number | null, max = 16): Set<number> {
  const keep = new Set<number>();
  if (length <= 0) return keep;
  keep.add(0);
  keep.add(length - 1);
  if (selected != null && selected >= 0 && selected < length) keep.add(selected);
  if (length <= max) {
    for (let i = 0; i < length; i++) keep.add(i);
    return keep;
  }
  const extra = Math.max(0, max - keep.size);
  const step = (length - 1) / (extra + 1);
  for (let n = 1; n <= extra; n++) keep.add(Math.round(n * step));
  return keep;
}

function boundsFor(
  anchor: { lat: number; lng: number } | null,
  buddies: PartyMapProps['buddies']
): { ne: [number, number]; sw: [number, number] } | null {
  const lats: number[] = [];
  const lngs: number[] = [];
  if (anchor) {
    lats.push(anchor.lat);
    lngs.push(anchor.lng);
  }
  for (const b of buddies) {
    if (b.position) {
      lats.push(b.position.lat);
      lngs.push(b.position.lng);
    }
  }
  if (lats.length === 0) return null;
  // Keep framing usable when someone is far away (don't zoom to country-scale).
  const spanLat = Math.max(...lats) - Math.min(...lats);
  const spanLng = Math.max(...lngs) - Math.min(...lngs);
  const pad = Math.min(0.08, Math.max(0.002, Math.max(spanLat, spanLng) * 0.15));
  return {
    ne: [Math.max(...lngs) + pad, Math.max(...lats) + pad],
    sw: [Math.min(...lngs) - pad, Math.min(...lats) - pad],
  };
}

export function MapboxMap({
  self,
  buddies,
  markers,
  communityMarkers = [],
  trails = [],
  gpxTracks = [],
  activeGpxTrackId = null,
  draftRoute = [],
  draftStops,
  onMoveDraftStop,
  selectedDraftIndex = null,
  onPressDraftWaypoint,
  onPressMap,
  onPressBuddy,
  onPressMarker,
  onPressCommunityMarker,
  selfAvatarUrl,
  selfDisplayName,
  focusUserId,
  focusNonce,
  focusCoord = null,
  sosUserId = null,
  lockCamera = false,
  followSelf = false,
  followHeading = null,
  onUserPan,
  basemap = 'outdoors',
  terrain3d = false,
  showPaths = true,
  showTopo = true,
  snapDraftTaps = false,
  flyTo: flyToTarget = null,
  hideSelf = false,
  style,
}: PartyMapProps) {
  const cameraRef = useRef<Camera>(null);
  const mapViewRef = useRef<MapView>(null);
  const didFitRef = useRef(false);
  const lastFitKey = useRef<string>('');
  const skipTerrainPitchRef = useRef(true);
  const zoomRef = useRef(terrain3d ? TERRAIN_ZOOM : 13.5);
  /** Last zoom we *want* while following. Not polluted by in-flight camera eases. */
  const followZoomRef = useRef(terrain3d ? TERRAIN_ZOOM : FOLLOW_ZOOM_2D);
  const cameraHoldUntilRef = useRef(0);
  const headingRef = useRef(0);
  const pitchRef = useRef(terrain3d ? INSPECT_PITCH : 0);
  const [mapBearing, setMapBearing] = useState(0);
  const [zoomUi, setZoomUi] = useState(zoomRef.current);
  const [pitchUi, setPitchUi] = useState(pitchRef.current);
  const draftRef = useRef(draftRoute);
  draftRef.current = draftRoute;
  const draftLine = useMemo(() => lineCoords(draftRoute), [draftRoute]);
  const draftPins = useMemo(
    () => pinIndices(draftRoute.length, selectedDraftIndex, 16),
    [draftRoute.length, selectedDraftIndex]
  );
  const inspect3d = terrain3d && !followSelf;
  const onPressMapRef = useRef(onPressMap);
  onPressMapRef.current = onPressMap;
  const snapDraftTapsRef = useRef(snapDraftTaps);
  snapDraftTapsRef.current = snapDraftTaps;
  const onUserPanRef = useRef(onUserPan);
  onUserPanRef.current = onUserPan;
  const panGestureRef = useRef<{
    lng: number;
    lat: number;
    zoom: number;
    pitch: number;
    heading: number;
  } | null>(null);
  const cameraCenter = useMemo(() => {
    if (self) return { lat: self.lat, lng: self.lng };
    const withPos = buddies.find((b) => b.position);
    if (withPos?.position) {
      return { lat: withPos.position.lat, lng: withPos.position.lng };
    }
    return getLastKnownFixSync() ?? { lat: 54.5, lng: -3.0 };
  }, [self, buddies]);
  const initialCameraRef = useRef({
    centerCoordinate: [cameraCenter.lng, cameraCenter.lat] as [number, number],
    zoomLevel: 13.5,
    pitch: 0,
  });

  const bounds = useMemo(
    () => boundsFor(self ?? cameraCenter, buddies),
    [self, cameraCenter, buddies]
  );
  const fitKey = useMemo(() => {
    const others = buddies
      .filter((b) => b.position)
      .map((b) => `${b.membership.userId}:${b.position!.lat.toFixed(3)},${b.position!.lng.toFixed(3)}`)
      .sort()
      .join('|');
    if (self) {
      return `${self.userId}:${self.lat.toFixed(3)},${self.lng.toFixed(3)}|${others}`;
    }
    return `pending|${others}`;
  }, [self, buddies]);

  useEffect(() => {
    if (!bounds || !cameraRef.current) return;
    if (lockCamera) {
      if (didFitRef.current) return;
      cameraRef.current.fitBounds(bounds.ne, bounds.sw, [100, 48, 180, 48], 0);
      if (terrain3d) {
        const z = clampInspectZoom(Math.max(zoomRef.current, 13));
        zoomRef.current = z;
        pitchRef.current = INSPECT_PITCH;
        setZoomUi(z);
        setPitchUi(INSPECT_PITCH);
        cameraRef.current.setCamera({
          pitch: INSPECT_PITCH,
          zoomLevel: z,
          animationDuration: 0,
        });
      }
      didFitRef.current = true;
      lastFitKey.current = fitKey;
      return;
    }
    if (followSelf || (terrain3d && !lockCamera)) {
      didFitRef.current = true;
      return;
    }
    if (focusUserId || focusCoord) {
      didFitRef.current = true;
      lastFitKey.current = fitKey;
      return;
    }
    // Re-fit when party composition / far joins change, not on every GPS tick.
    if (didFitRef.current && lastFitKey.current === fitKey) return;
    // First fit: snap with no animation so we don't wait on a 600ms camera move
    // before the user can read the map.
    const duration = didFitRef.current ? 600 : 0;
    cameraRef.current.fitBounds(bounds.ne, bounds.sw, [100, 48, 180, 48], duration);
    didFitRef.current = true;
    lastFitKey.current = fitKey;
  }, [bounds, focusUserId, focusCoord, fitKey, lockCamera, followSelf, terrain3d]);

  useEffect(() => {
    if (lockCamera) return;
    if (!cameraRef.current) return;

    if (focusCoord) {
      cameraRef.current.setCamera({
        centerCoordinate: [focusCoord.lng, focusCoord.lat],
        zoomLevel: 15.2,
        animationDuration: 900,
        animationMode: 'flyTo',
      });
      return;
    }

    if (!focusUserId) return;

    const buddy = buddies.find((b) => b.membership.userId === focusUserId);
    const target =
      buddy?.position ?? (self && focusUserId === self.userId ? self : null);
    if (!target) return;

    cameraRef.current.setCamera({
      centerCoordinate: [target.lng, target.lat],
      zoomLevel: 15.2,
      animationDuration: 900,
      animationMode: 'flyTo',
    });
  }, [focusUserId, focusNonce, focusCoord, buddies, self, lockCamera]);

  // A place the user asked for. Works while planning (lockCamera).
  const flyNonce = flyToTarget?.nonce ?? null;
  useEffect(() => {
    if (!flyToTarget || !cameraRef.current) return;
    cameraRef.current.setCamera({
      centerCoordinate: [flyToTarget.lng, flyToTarget.lat],
      zoomLevel: flyToTarget.zoom ?? 14,
      animationDuration: 900,
      animationMode: 'flyTo',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyNonce]);

  const prevTerrain3dRef = useRef(terrain3d);
  const prevFollowTerrainRef = useRef(terrain3d);
  const prevFollowRef = useRef(followSelf);
  const selfRef = useRef(self);
  selfRef.current = self;
  const followSelfRef = useRef(followSelf);
  followSelfRef.current = followSelf;
  const terrain3dRef = useRef(terrain3d);
  terrain3dRef.current = terrain3d;
  const [keepDem, setKeepDem] = useState(terrain3d);
  const [terrainExag, setTerrainExag] = useState(terrain3d ? TERRAIN_EXAGGERATION : 0);
  const prevKeepDemRef = useRef(keepDem);
  useEffect(() => {
    if (terrain3d) {
      setKeepDem(true);
      setTerrainExag(TERRAIN_EXAGGERATION);
      return;
    }
    // Let the camera flatten before the DEM drops, otherwise 3D→2D snaps.
    const exagId = setTimeout(() => setTerrainExag(0), 520);
    const demId = setTimeout(() => setKeepDem(false), 900);
    return () => {
      clearTimeout(exagId);
      clearTimeout(demId);
    };
  }, [terrain3d]);

  useEffect(() => {
    const wasKeep = prevKeepDemRef.current;
    prevKeepDemRef.current = keepDem;
    if (!wasKeep || keepDem || terrain3d || !cameraRef.current) return;
    // Terrain unmount can restore the pitched camera on Android — pin 2D again.
    const selfPos = selfRef.current;
    cameraRef.current.setCamera({
      ...(selfPos ? { centerCoordinate: [selfPos.lng, selfPos.lat] } : {}),
      pitch: 0,
      ...(followSelfRef.current ? {} : { heading: 0 }),
      animationDuration: 0,
    });
    pitchRef.current = 0;
    setPitchUi(0);
  }, [keepDem, terrain3d]);

  const bumpZoom = (delta: number) => {
    const next = inspect3d
      ? clampInspectZoom(zoomRef.current + delta)
      : clampTerrainZoom(zoomRef.current + delta);
    zoomRef.current = next;
    followZoomRef.current = next;
    setZoomUi(next);
    if (!cameraRef.current) return;
    if (followSelf && selfRef.current && !lockCamera && !focusCoord) {
      if (terrain3d) {
        const look = terrainLookAt(selfRef.current, { zoom: next });
        cameraRef.current.setCamera({
          centerCoordinate: [look.lng, look.lat],
          zoomLevel: next,
          heading: look.heading,
          pitch: look.pitch,
          animationDuration: 280,
          animationMode: 'easeTo',
        });
        return;
      }
      cameraRef.current.setCamera({
        centerCoordinate: [selfRef.current.lng, selfRef.current.lat],
        zoomLevel: next,
        pitch: 0,
        animationDuration: 280,
        animationMode: 'easeTo',
      });
      return;
    }
    cameraRef.current.zoomTo(next, 280);
  };

  const nudgeInspectCamera = (opts: {
    headingDelta?: number;
    pitchDelta?: number;
    heading?: number;
  }) => {
    if (!cameraRef.current) return;
    const heading =
      opts.heading != null
        ? wrapHeading(opts.heading)
        : wrapHeading(headingRef.current + (opts.headingDelta ?? 0));
    const pitch = clampInspectPitch(pitchRef.current + (opts.pitchDelta ?? 0));
    headingRef.current = heading;
    pitchRef.current = pitch;
    setMapBearing(Math.round(heading / 5) * 5);
    setPitchUi(pitch);
    cameraRef.current.setCamera({
      heading,
      pitch,
      animationDuration: 320,
      animationMode: 'easeTo',
    });
  };

  useEffect(() => {
    if (!followSelf || lockCamera || focusCoord || !self || !cameraRef.current) {
      prevFollowRef.current = followSelf;
      prevFollowTerrainRef.current = terrain3d;
      return;
    }
    if (focusUserId && focusUserId !== self.userId) {
      prevFollowRef.current = followSelf;
      prevFollowTerrainRef.current = terrain3d;
      return;
    }
    const entering3d = terrain3d && !prevFollowTerrainRef.current;
    const leaving3d = !terrain3d && prevFollowTerrainRef.current;
    prevFollowTerrainRef.current = terrain3d;
    const startingFollow = !prevFollowRef.current;
    prevFollowRef.current = followSelf;

    if (startingFollow) {
      const def = terrain3d ? TERRAIN_ZOOM : FOLLOW_ZOOM_2D;
      followZoomRef.current = def;
      zoomRef.current = def;
      setZoomUi(def);
    }

    const now = Date.now();
    if (entering3d || leaving3d) {
      cameraHoldUntilRef.current = now + 650;
    } else if (now < cameraHoldUntilRef.current) {
      return;
    }

    const zoom = clampTerrainZoom(followZoomRef.current);
    const yaw =
      followHeading != null && Number.isFinite(followHeading) && followHeading >= 0
        ? followHeading
        : self.heading != null && Number.isFinite(self.heading) && self.heading >= 0
          ? self.heading
          : undefined;

    if (leaving3d) {
      pitchRef.current = 0;
      setPitchUi(0);
      cameraRef.current.setCamera({
        centerCoordinate: [self.lng, self.lat],
        pitch: 0,
        zoomLevel: zoom,
        ...(yaw != null ? { heading: yaw } : {}),
        animationDuration: 520,
        animationMode: 'easeTo',
      });
      return;
    }

    const look = terrain3d
      ? terrainLookAt({ ...self, heading: yaw ?? null }, { zoom })
      : {
          lat: self.lat,
          lng: self.lng,
          heading: yaw,
          zoom,
          pitch: 0,
        };
    if (!Number.isFinite(look.lat) || !Number.isFinite(look.lng)) return;
    cameraRef.current.setCamera({
      centerCoordinate: [look.lng, look.lat],
      ...(look.heading != null && Number.isFinite(look.heading)
        ? { heading: look.heading }
        : {}),
      pitch: look.pitch,
      zoomLevel: zoom,
      animationDuration: entering3d || startingFollow ? 700 : 160,
      animationMode: entering3d ? 'flyTo' : 'easeTo',
    });
  }, [
    followSelf,
    lockCamera,
    focusCoord,
    focusUserId,
    self?.lat,
    self?.lng,
    self?.heading != null && self.heading >= 0 ? Math.round(self.heading / 4) * 4 : -1,
    followHeading != null && followHeading >= 0 ? Math.round(followHeading / 4) * 4 : -1,
    terrain3d,
  ]);

  useEffect(() => {
    if (!cameraRef.current) return;
    const wasOn = prevTerrain3dRef.current;
    prevTerrain3dRef.current = terrain3d;
    if (skipTerrainPitchRef.current) {
      skipTerrainPitchRef.current = false;
      return;
    }
    if (terrain3d && !wasOn) {
      if (!followSelf) {
        const draft = draftRef.current;
        const last = draft.length > 0 ? draft[draft.length - 1] : null;
        const selfPos = selfRef.current;
        const z = clampInspectZoom(zoomRef.current < 12 ? 13.5 : zoomRef.current);
        zoomRef.current = z;
        pitchRef.current = INSPECT_PITCH;
        setZoomUi(z);
        setPitchUi(INSPECT_PITCH);
        cameraRef.current.setCamera({
          ...(last
            ? { centerCoordinate: last }
            : selfPos
              ? { centerCoordinate: [selfPos.lng, selfPos.lat] }
              : {}),
          zoomLevel: z,
          pitch: INSPECT_PITCH,
          animationDuration: 700,
          animationMode: 'easeTo',
        });
        didFitRef.current = true;
      }
      return;
    }
    if (!terrain3d && wasOn) {
      // Follow/GPX camera owns the flatten while still tracking the user.
      if (followSelf) return;
      const selfPos = selfRef.current;
      pitchRef.current = 0;
      headingRef.current = 0;
      setPitchUi(0);
      setMapBearing(0);
      // Android ignores a pitch-only setCamera — always send a center.
      cameraRef.current.setCamera({
        centerCoordinate: selfPos
          ? [selfPos.lng, selfPos.lat]
          : [cameraCenter.lng, cameraCenter.lat],
        pitch: 0,
        heading: 0,
        zoomLevel: zoomRef.current,
        animationDuration: 480,
        animationMode: 'easeTo',
      });
      didFitRef.current = true;
    }
  }, [terrain3d, followSelf, lockCamera, focusCoord]);

  return (
    <View style={[styles.fill, style]}>
      <MapView
        ref={mapViewRef}
        style={styles.fill}
        styleURL={styleURLFor(basemap)}
        compassEnabled
        compassFadeWhenNorth={!terrain3d}
        logoEnabled={false}
        attributionEnabled
        scaleBarEnabled={false}
        scrollEnabled
        zoomEnabled
        pitchEnabled={terrain3d}
        rotateEnabled
        onCameraChanged={(state) => {
          const z = state.properties.zoom;
          const gesture = state.gestures?.isGestureActive === true;
          if (Number.isFinite(z)) {
            zoomRef.current = z;
            if (gesture || !followSelfRef.current) {
              followZoomRef.current = clampTerrainZoom(z);
            }
            const q = Math.round(z * 10) / 10;
            setZoomUi((prev) => (prev === q ? prev : q));
          }
          const h = state.properties.heading;
          if (Number.isFinite(h)) {
            headingRef.current = h;
            const q = Math.round(h / 5) * 5;
            setMapBearing((prev) => (prev === q ? prev : q));
          }
          const p = state.properties.pitch;
          if (Number.isFinite(p)) {
            pitchRef.current = p;
            const q = Math.round(p);
            setPitchUi((prev) => (prev === q ? prev : q));
          }
          const center = state.properties.center;
          if (!gesture) {
            panGestureRef.current = null;
          } else if (
            followSelfRef.current &&
            Array.isArray(center) &&
            Number.isFinite(center[0]) &&
            Number.isFinite(center[1])
          ) {
            const lng = center[0];
            const lat = center[1];
            if (!panGestureRef.current) {
              panGestureRef.current = {
                lng,
                lat,
                zoom: Number.isFinite(z) ? z : zoomRef.current,
                pitch: Number.isFinite(p) ? p : pitchRef.current,
                heading: Number.isFinite(h) ? h : headingRef.current,
              };
            } else {
              const start = panGestureRef.current;
              const dZoom = Math.abs((Number.isFinite(z) ? z : start.zoom) - start.zoom);
              const dPitch = Math.abs((Number.isFinite(p) ? p : start.pitch) - start.pitch);
              const dM = distanceM({ lat, lng }, { lat: start.lat, lng: start.lng });
              // Pinch / pitch keep follow. A one-finger drag drops it.
              if (dZoom < 0.25 && dPitch < 5 && dM > 40) {
                panGestureRef.current = null;
                onUserPanRef.current?.();
              }
            }
          }
        }}
        onPress={(e) => {
          const coords = e.geometry?.coordinates;
          const press = onPressMapRef.current;
          if (!coords || !press) return;
          const lng = coords[0];
          const lat = coords[1];
          if (!snapDraftTapsRef.current) {
            press(lat, lng);
            return;
          }
          const props = e.properties as { screenPointX?: number; screenPointY?: number } | null;
          void snapDraftTapOnMap(
            mapViewRef.current,
            lng,
            lat,
            props?.screenPointX,
            props?.screenPointY
          ).then(([slng, slat]) => {
            onPressMapRef.current?.(slat, slng);
          });
        }}
      >
        <Camera
          ref={cameraRef}
          defaultSettings={initialCameraRef.current}
          minZoomLevel={10}
          maxZoomLevel={20}
        />

        {basemap === 'outdoors' ? (
          <>
            <BackgroundLayer
              id="land"
              existing
              style={{ backgroundColor: TRAILMATES_PAPER }}
            />
            <FillLayer
              id="landcover"
              existing
              style={{
                fillColor: LANDCOVER_FILL_COLOR,
                fillOpacity: TRAILMATES_LANDCOVER_OPACITY,
                fillAntialias: false,
              }}
            />
            <FillLayer
              id="hillshade"
              existing
              style={{ fillColor: TRAILMATES_HILLSHADE_COLOR }}
            />
            <LineLayer
              id="contour-line"
              existing
              style={{
                lineColor: TRAILMATES_CONTOUR_COLOR,
                lineWidth: TRAILMATES_CONTOUR_WIDTH,
                lineOpacity: TRAILMATES_CONTOUR_OPACITY,
              }}
            />
            <SymbolLayer
              id="contour-label"
              existing
              style={{
                textColor: CONTOUR_LABEL_COLOR,
                textHaloColor: CONTOUR_LABEL_HALO,
              }}
            />
            {TRAILMATES_MUTE_PATH_LAYERS.map((id) => (
              <LineLayer key={id} id={id} existing style={{ lineOpacity: 0 }} />
            ))}
          </>
        ) : null}

        {keepDem ? (
          <RasterDemSource
            id="mapbox-dem"
            url={MAPBOX_DEM_URL}
            tileSize={514}
            maxZoomLevel={14}
          >
            <Terrain
              sourceID="mapbox-dem"
              style={{ exaggeration: terrainExag }}
            />
            {terrain3d && basemap !== 'outdoors' ? (
              <HillshadeLayer
                id="terrain-hillshade"
                style={{
                  hillshadeExaggeration: 0.45,
                  hillshadeIlluminationAnchor: 'viewport',
                }}
              />
            ) : null}
          </RasterDemSource>
        ) : null}
        {terrain3d ? (
          <SkyLayer
            id="sky"
            style={{
              skyType: 'atmosphere',
              skyAtmosphereSun: [0, 78],
              skyAtmosphereSunIntensity: 12,
              skyAtmosphereColor: 'rgb(170, 205, 240)',
            }}
          />
        ) : null}
        {terrain3d ? (
          <Atmosphere
            style={{
              color: 'rgb(186, 210, 235)',
              highColor: 'rgb(36, 92, 223)',
              horizonBlend: 0.08,
              spaceColor: 'rgb(11, 16, 28)',
              starIntensity: 0.15,
            }}
          />
        ) : null}

        {showTopo && basemap !== 'outdoors' ? (
          <VectorSource id={TOPO_SOURCE_ID} url={TOPO_SOURCE_URL} maxZoomLevel={15}>
            <LineLayer
              id={TOPO_CONTOUR_MINOR}
              sourceLayerID="contour"
              filter={[...CONTOUR_MINOR_FILTER]}
              belowLayerID={basemap === 'satellite' ? undefined : TOPO_CONTOUR_BELOW[0]}
              minZoomLevel={TOPO_CONTOUR_MIN_ZOOM}
              style={{
                lineColor: CONTOUR_MINOR_COLOR,
                lineWidth: CONTOUR_MINOR_WIDTH,
                lineOpacity: 0.55,
                lineCap: 'butt',
              }}
            />
            <LineLayer
              id={TOPO_CONTOUR_INDEX}
              sourceLayerID="contour"
              filter={[...CONTOUR_INDEX_FILTER]}
              belowLayerID={basemap === 'satellite' ? undefined : TOPO_CONTOUR_BELOW[0]}
              minZoomLevel={TOPO_CONTOUR_MIN_ZOOM}
              style={{
                lineColor: CONTOUR_INDEX_COLOR,
                lineWidth: CONTOUR_INDEX_WIDTH,
                lineOpacity: 0.82,
                lineCap: 'butt',
              }}
            />
            {basemap !== 'satellite' ? (
              <SymbolLayer
                id={TOPO_CONTOUR_LABEL}
                sourceLayerID="contour"
                filter={[...CONTOUR_INDEX_FILTER]}
                belowLayerID={TOPO_LABEL_BELOW[0]}
                minZoomLevel={TOPO_LABEL_MIN_ZOOM}
                style={{
                  textField: ['concat', ['to-string', ['get', 'ele']], ' m'],
                  symbolPlacement: 'line',
                  textSize: 11,
                  textColor: CONTOUR_LABEL_COLOR,
                  textHaloColor: CONTOUR_LABEL_HALO,
                  textHaloWidth: 1.2,
                  textFont: ['DIN Pro Medium', 'Arial Unicode MS Regular'],
                  textPadding: 10,
                  textMaxAngle: 25,
                  textPitchAlignment: 'viewport',
                }}
              />
            ) : null}
          </VectorSource>
        ) : null}

        {showPaths ? (
          <VectorSource id={PATH_SOURCE_ID} url={PATH_SOURCE_URL} maxZoomLevel={16}>
            <LineLayer
              id={PATH_LAYER_LINE}
              sourceLayerID={PATH_SOURCE_LAYER}
              filter={[...PATH_FILTER]}
              minZoomLevel={PATH_MIN_ZOOM}
              style={{
                lineColor: colors.osmPath,
                lineWidth: PATH_LINE_WIDTH,
                lineOpacity: 0.9,
                lineCap: 'round',
                lineJoin: 'round',
                lineDasharray: PATH_LINE_DASHARRAY,
              }}
            />
          </VectorSource>
        ) : null}

        {trails.map((trail) => (
          <ShapeSource
            key={`trail-${trail.id}`}
            id={`trail-${trail.id}`}
            shape={{
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: trail.coordinates,
              },
            }}
          >
            <LineLayer
              id={`trail-line-${trail.id}`}
              style={{
                lineColor: trail.isSelf ? colors.trailSelf : trail.colour,
                lineWidth: trail.isSelf ? 5 : 3,
                lineOpacity: 0.92,
                lineCap: 'round',
                lineJoin: 'round',
                ...(trail.isSelf ? {} : { lineDasharray: [1.2, 1.6] }),
              }}
            />
          </ShapeSource>
        ))}

        {gpxTracks.map((track) => {
          const active = activeGpxTrackId === track.id;
          const coords = lineCoords(track.coordinates);
          if (coords.length < 2) return null;
          return (
          <ShapeSource
            key={`gpx-${track.id}`}
            id={`gpx-${track.id}`}
            shape={{
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: coords,
              },
            }}
          >
            <LineLayer
              id={`gpx-casing-${track.id}`}
              style={routeCasingStyle(active)}
            />
            <LineLayer
              id={`gpx-line-${track.id}`}
              style={routeLineStyle(active)}
            />
          </ShapeSource>
          );
        })}

        {gpxTracks.map((track) => {
          if (activeGpxTrackId !== track.id) return null;
          const wps = extractNavWaypoints(track.coordinates, track.controlPoints);
          const keep = pinIndices(wps.length, null, 12);
          return wps.filter((_, i) => keep.has(i)).map((wp) => {
            if (!Number.isFinite(wp.at.lat) || !Number.isFinite(wp.at.lng)) return null;
            const short =
              wp.kind === 'start' ? 'S' : wp.kind === 'finish' ? 'F' : wp.label;
            return (
              <MarkerView
                key={`nav-wp-${track.id}-${wp.seq}`}
                id={`nav-wp-${track.id}-${wp.seq}`}
                coordinate={[wp.at.lng, wp.at.lat]}
                anchor={{ x: 0.5, y: 0.5 }}
                allowOverlap
              >
                <View
                  accessibilityLabel={`Waypoint ${wp.label}`}
                  style={styles.navWp}
                >
                  <Text style={styles.navWpText}>{short}</Text>
                </View>
              </MarkerView>
            );
          });
        })}

        {draftLine.length >= 2 ? (
          <ShapeSource
            id="draft-route"
            shape={{
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: draftLine },
            }}
          >
            <LineLayer
              id="draft-route-casing"
              style={{
                lineColor: colors.routeCasing,
                lineWidth: 8,
                lineOpacity: 0.9,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <LineLayer
              id="draft-route-line"
              style={{
                lineColor: colors.route,
                lineWidth: 4,
                lineOpacity: 0.98,
                lineCap: 'round',
                lineJoin: 'round',
                lineDasharray: [2, 1.5],
              }}
            />
          </ShapeSource>
        ) : null}

        {(draftStops ?? []).map(([lng, lat], i) => {
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
          const selected = selectedDraftIndex === i;
          return (
            // A PointAnnotation (not a MarkerView) because only annotations can
            // be dragged. It is drawn from a snapshot of its child, so the key
            // changes with anything that changes how the pin looks.
            <PointAnnotation
              key={`draft-stop-${i}-${selected ? 'on' : 'off'}-${draftStops?.length ?? 0}`}
              id={`draft-stop-${i}`}
              coordinate={[lng, lat]}
              anchor={{ x: 0.5, y: 0.5 }}
              draggable={!!onMoveDraftStop}
              onSelected={() => onPressDraftWaypoint?.(i)}
              onDeselected={() => onPressDraftWaypoint?.(i)}
              onDragEnd={(feature) => {
                const at = feature?.geometry?.coordinates;
                if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return;
                onMoveDraftStop?.(i, at[1], at[0]);
              }}
            >
              <View
                collapsable={false}
                accessibilityLabel={selected ? `Selected stop ${i + 1}` : `Stop ${i + 1}`}
                style={[
                  styles.draftStop,
                  i === 0 && styles.draftStopStart,
                  selected && styles.draftStopSelected,
                ]}
              >
                <Text style={styles.draftStopText}>{i + 1}</Text>
              </View>
            </PointAnnotation>
          );
        })}

        {(draftStops ? [] : draftRoute).map(([lng, lat], i) => {
          if (!draftPins.has(i) || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
          const selected = selectedDraftIndex === i;
          return (
            <MarkerView
              key={`draft-wp-${i}`}
              id={`draft-wp-${i}`}
              coordinate={[lng, lat]}
              allowOverlap
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  selected ? `Selected waypoint ${i + 1}` : `Waypoint ${i + 1}`
                }
                hitSlop={10}
                onPress={() => onPressDraftWaypoint?.(i)}
                style={[styles.draftDot, selected && styles.draftDotSelected]}
              />
            </MarkerView>
          );
        })}

        {markers.map((m) => (
          <MarkerView
            key={m.id}
            coordinate={[m.lng, m.lat]}
            anchor={{ x: 0.5, y: 0.5 }}
            allowOverlap
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${m.type} marker`}
              onPress={() => onPressMarker?.(m)}
              hitSlop={8}
            >
              <MarkerIcon type={m.type} size={26} imageUrl={m.imageUrl} />
            </Pressable>
          </MarkerView>
        ))}

        {communityMarkers.map((m) => (
          <MarkerView
            key={`c-${m.id}`}
            coordinate={[m.lng, m.lat]}
            anchor={{ x: 0.5, y: 0.5 }}
            allowOverlap
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Community ${m.type}`}
              onPress={() => onPressCommunityMarker?.(m)}
              hitSlop={8}
              style={styles.communityWrap}
            >
              <MarkerIcon type={m.type} size={24} imageUrl={m.imageUrl} />
            </Pressable>
          </MarkerView>
        ))}

        {buddies.map((buddy) => {
          if (!buddy.position) return null;
          const colour = pinColor(memberIndex(buddy.membership.userId));
          const heading = buddy.position.heading;
          const userId = buddy.membership.userId;
          const focused = focusUserId === userId;
          const inSos = sosUserId === userId;
          const avatar = buddy.membership.avatarUrl;
          const person = {
            name: buddy.membership.displayName,
            distanceM: buddy.distanceM,
            isStale: buddy.isStale,
            ageMs: buddy.ageMs,
            statusLabel: buddy.membership.status ? memberStatusLabel(buddy.membership.status) : null,
          };
          const ring = focused && !inSos ? colors.accent : PIN_RING_COLOR[pinRing(person, inSos)];
          const label = pinLabel(person);
          return (
            <MarkerView
              key={userId}
              coordinate={[buddy.position.lng, buddy.position.lat]}
              anchor={{ x: 0.5, y: 0.5 }}
              allowOverlap
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${label}, open details`}
                onPress={() => onPressBuddy?.(userId)}
                style={styles.personWrap}
              >
                {/* Same height as the label below, so the avatar sits on the position. */}
                <View style={styles.personSpacer}>
                  {heading != null && !buddy.isStale ? (
                    <View
                      style={[
                        styles.personHeading,
                        { borderBottomColor: colour, transform: [{ rotate: `${heading}deg` }] },
                      ]}
                    />
                  ) : null}
                </View>
                <View
                  style={[
                    styles.person,
                    { backgroundColor: colour, borderColor: ring },
                    inSos && styles.personSos,
                    buddy.isStale && styles.personStale,
                  ]}
                >
                  {avatar ? (
                    <Image source={{ uri: avatar }} style={styles.pinImage} resizeMode="cover" />
                  ) : (
                    <Text style={styles.personText}>{initials(buddy.membership.displayName)}</Text>
                  )}
                </View>
                <Text style={styles.personLabel} numberOfLines={1}>
                  {label}
                </Text>
              </Pressable>
            </MarkerView>
          );
        })}

        {self && !hideSelf && Number.isFinite(self.lat) && Number.isFinite(self.lng) ? (
          <MarkerView
            coordinate={[self.lng, self.lat]}
            anchor={terrain3d ? { x: 0.5, y: 0.5 } : { x: 0.5, y: 1 }}
            allowOverlap
          >
            {terrain3d ? (
              <NavPuck
                headingDeg={
                  self.heading != null && Number.isFinite(self.heading) && self.heading >= 0
                    ? self.heading
                    : null
                }
                mapBearingDeg={Number.isFinite(mapBearing) ? mapBearing : 0}
                sos={sosUserId === 'self'}
              />
            ) : (
            <View style={styles.pinWrap}>
              {self.heading != null && Number.isFinite(self.heading) ? (
                <View
                  style={[
                    styles.heading,
                    {
                      borderBottomColor: colors.accent,
                      transform: [
                        {
                          rotate: `${(((self.heading - (Number.isFinite(mapBearing) ? mapBearing : 0)) % 360) + 360) % 360}deg`,
                        },
                      ],
                    },
                  ]}
                />
              ) : null}
              <View
                style={[
                  styles.pin,
                  styles.selfPin,
                  sosUserId === 'self' && styles.pinSos,
                ]}
              >
                {selfAvatarUrl ? (
                  <Image
                    source={{ uri: selfAvatarUrl }}
                    style={styles.pinImage}
                    resizeMode="cover"
                  />
                ) : (
                  <Text style={styles.selfText}>{initials(selfDisplayName ?? 'You')}</Text>
                )}
              </View>
              {selfDisplayName ? (
                <Text style={styles.selfLabel} numberOfLines={1}>
                  {selfDisplayName}
                </Text>
              ) : null}
            </View>
            )}
          </MarkerView>
        ) : null}
      </MapView>
      {followSelf || terrain3d ? (
        <View
          pointerEvents="box-none"
          style={[styles.zoomStack, followSelf && !inspect3d ? styles.zoomStackNav : null]}
        >
          {inspect3d ? (
            <InspectCameraPad
              headingDeg={mapBearing}
              pitch={pitchUi}
              zoom={zoomUi}
              zoomMin={11}
              zoomMax={TERRAIN_ZOOM_MAX}
              onRotate={(delta) => nudgeInspectCamera({ headingDelta: delta })}
              onPitch={(delta) => nudgeInspectCamera({ pitchDelta: delta })}
              onZoom={(delta) => bumpZoom(delta)}
              onResetNorth={() => nudgeInspectCamera({ heading: 0 })}
            />
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
                disabled={zoomUi >= TERRAIN_ZOOM_MAX - 0.05}
                onPress={() => bumpZoom(ZOOM_STEP)}
                style={({ pressed }) => [
                  styles.zoomBtn,
                  zoomUi >= TERRAIN_ZOOM_MAX - 0.05 && styles.zoomBtnDisabled,
                  pressed && styles.zoomBtnPressed,
                ]}
              >
                <Ionicons name="add" size={22} color={colors.text} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zoom out"
                disabled={zoomUi <= TERRAIN_ZOOM_MIN + 0.05}
                onPress={() => bumpZoom(-ZOOM_STEP)}
                style={({ pressed }) => [
                  styles.zoomBtn,
                  zoomUi <= TERRAIN_ZOOM_MIN + 0.05 && styles.zoomBtnDisabled,
                  pressed && styles.zoomBtnPressed,
                ]}
              >
                <Ionicons name="remove" size={22} color={colors.text} />
              </Pressable>
            </>
          )}
        </View>
      ) : null}
      {!self && !hideSelf ? (
        <View style={styles.loadingBanner} pointerEvents="none">
          <Text style={styles.emptyText}>Getting GPS…</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 240 },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  loadingBanner: {
    position: 'absolute',
    top: 12,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  zoomStack: {
    position: 'absolute',
    left: 12,
    top: '32%',
    gap: 8,
    zIndex: 4,
  },
  /** Sit below the turn HUD + stats card so +/- aren't covered in follow. */
  zoomStackNav: {
    top: 'auto',
    bottom: '28%',
  },
  zoomBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBtnDisabled: { opacity: 0.4 },
  zoomBtnPressed: { opacity: 0.75 },
  emptyText: {
    color: '#F5F7FA',
    fontSize: 13,
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(11,15,20,0.72)',
  },
  pinWrap: { alignItems: 'center', width: 44, height: 48, justifyContent: 'flex-end' },
  stale: { opacity: 0.45 },
  focusRing: {
    position: 'absolute',
    bottom: 0,
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    opacity: 0.9,
  },
  sosRing: {
    position: 'absolute',
    bottom: -2,
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 3,
    borderColor: colors.danger,
    opacity: 1,
  },
  pinSos: {
    borderColor: colors.danger,
    borderWidth: 3,
  },
  heading: {
    position: 'absolute',
    top: 0,
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  pin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  selfPin: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    backgroundColor: colors.accent,
  },
  selfText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  /** A person: spacer, avatar, label. The spacer keeps the avatar centred on their position. */
  personWrap: { alignItems: 'center', minWidth: 48 },
  personSpacer: { height: 20, justifyContent: 'flex-end', alignItems: 'center' },
  personHeading: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginBottom: 1,
  },
  person: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  personSos: { borderWidth: 4 },
  personStale: { opacity: 0.6 },
  personText: { color: '#12272A', fontSize: 13, fontWeight: '700' },
  personLabel: {
    marginTop: 2,
    height: 18,
    lineHeight: 18,
    maxWidth: 140,
    paddingHorizontal: 7,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    color: colors.text,
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
  },
  pinText: { color: '#0B0F14', fontSize: 11, fontWeight: '700' },
  pinImage: { width: '100%', height: '100%' },
  communityWrap: {
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 10,
    overflow: 'hidden',
  },
  selfLabel: {
    marginTop: 2,
    maxWidth: 96,
    paddingHorizontal: 7,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: colors.accent,
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 18,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  draftDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.route,
    borderWidth: 2,
    borderColor: colors.routeCasing,
  },
  draftDotSelected: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.accent,
    borderColor: '#fff',
    borderWidth: 3,
  },
  /** Numbered planner stop: big enough to hit with a thumb. */
  draftStop: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.routeIdle,
    borderWidth: 2,
    borderColor: colors.routeCasing,
  },
  draftStopStart: { backgroundColor: '#15803D' },
  draftStopSelected: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accent,
    borderColor: '#fff',
    borderWidth: 3,
  },
  draftStopText: { color: '#fff', fontSize: 13, lineHeight: 16, fontWeight: '700' },
  navWp: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 4,
    borderRadius: 11,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.routeFollow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navWpText: {
    color: colors.text,
    fontSize: 10,
    fontWeight: '700',
  },
});
