import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import mapboxgl from 'mapbox-gl';

import { InspectCameraPad } from '@/components/PartyMap/InspectCameraPad';

import { initials } from '@/lib/format';
import { getMapboxToken } from '@/lib/mapbox';
import { memberStatusLabel } from '@/lib/memberStatus';
import { PIN_RING_COLOR, pinLabel, pinRing } from '@/lib/pinLabel';
import { memberIndex } from '@/lib/mockData';
import {
  MAPBOX_DEM_URL,
  TERRAIN_EXAGGERATION,
  TERRAIN_PITCH,
  FOLLOW_ZOOM_2D,
  TERRAIN_ZOOM,
  TERRAIN_ZOOM_MAX,
  TERRAIN_ZOOM_MIN,
  clampTerrainZoom,
  INSPECT_PITCH,
  clampInspectPitch,
  clampInspectZoom,
  styleURLFor,
  terrainLookAt,
  wrapHeading,
  type MapBasemap,
} from '@/lib/mapStyle';
import { snapPointToPathFeatures, type PathFeature } from '@/lib/mapMatch';
import {
  PATH_FILTER,
  PATH_LAYER_CASING,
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
import { applyTrailmatesStyle } from '@/lib/trailmatesStyle';
import { colors, markerColors, pinColor } from '@/lib/theme';
import type { MarkerType } from '@/types/party';
import type { PartyMapProps } from './RelativeMap';

const ZOOM_STEP = 0.7;

function ensureCss() {
  if (typeof document === 'undefined') return;
  const id = 'mapbox-gl-css';
  if (!document.getElementById(id)) {
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = 'https://api.mapbox.com/mapbox-gl-js/v3.9.2/mapbox-gl.css';
    document.head.appendChild(link);
  }
  const pulseId = 'buddytracker-sos-pulse';
  if (!document.getElementById(pulseId)) {
    const style = document.createElement('style');
    style.id = pulseId;
    style.textContent =
      '@keyframes bt-sos-pulse{from{opacity:1;transform:scale(1)}to{opacity:.45;transform:scale(1.12)}}';
    document.head.appendChild(style);
  }
}

function boundsFor(
  self: NonNullable<PartyMapProps['self']>,
  buddies: PartyMapProps['buddies']
): [[number, number], [number, number]] {
  const lats = [self.lat];
  const lngs = [self.lng];
  for (const b of buddies) {
    if (b.position) {
      lats.push(b.position.lat);
      lngs.push(b.position.lng);
    }
  }
  const pad = 0.002;
  return [
    [Math.min(...lngs) - pad, Math.min(...lats) - pad],
    [Math.max(...lngs) + pad, Math.max(...lats) + pad],
  ];
}

function applyWebTerrain(map: mapboxgl.Map, on: boolean, basemap: MapBasemap) {
  const srcId = 'mapbox-dem';
  const hillId = 'terrain-hillshade';
  if (on) {
    if (!map.getSource(srcId)) {
      map.addSource(srcId, {
        type: 'raster-dem',
        url: MAPBOX_DEM_URL,
        tileSize: 512,
        maxzoom: 14,
      });
    }
    map.setTerrain({ source: srcId, exaggeration: TERRAIN_EXAGGERATION });
    if (basemap === 'outdoors') {
      if (map.getLayer(hillId)) map.removeLayer(hillId);
    } else if (!map.getLayer(hillId)) {
      const before = map.getStyle().layers?.find((l) => l.type === 'symbol')?.id;
      const spec = {
        id: hillId,
        type: 'hillshade' as const,
        source: srcId,
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-illumination-anchor': 'viewport' as const,
        },
      };
      if (before) map.addLayer(spec, before);
      else map.addLayer(spec);
    }
    try {
      map.setFog({
        color: 'rgb(186, 210, 235)',
        'high-color': 'rgb(36, 92, 223)',
        'horizon-blend': 0.08,
        'space-color': 'rgb(11, 16, 28)',
        'star-intensity': 0.12,
      });
    } catch {
      // Older GL builds without fog.
    }
    map.touchPitch.enable();
    return;
  }
  if (map.getLayer(hillId)) map.removeLayer(hillId);
  try {
    if (map.getSource(srcId) && map.getTerrain()) {
      map.setTerrain({ source: srcId, exaggeration: 0 });
    }
  } catch {
    if (map.getTerrain()) map.setTerrain(null);
  }
  try {
    map.setFog(null);
  } catch {
    try {
      map.setFog(undefined);
    } catch {
      // ignore
    }
  }
  map.touchPitch.disable();
}

function firstExistingLayerId(map: mapboxgl.Map, candidates: readonly string[]): string | undefined {
  for (const id of candidates) {
    if (map.getLayer(id)) return id;
  }
  return map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id;
}

function dropWebTopoOverlay(map: mapboxgl.Map) {
  for (const id of [
    TOPO_CONTOUR_LABEL,
    TOPO_CONTOUR_INDEX,
    TOPO_CONTOUR_MINOR,
  ]) {
    try {
      if (map.getLayer(id)) map.removeLayer(id);
    } catch {
      // Style may already have been swapped.
    }
  }
  try {
    if (map.getSource(TOPO_SOURCE_ID)) map.removeSource(TOPO_SOURCE_ID);
  } catch {
    // ignore
  }
}

function applyWebTopoOverlay(
  map: mapboxgl.Map,
  on: boolean,
  basemap: MapBasemap
) {
  dropWebTopoOverlay(map);
  if (!on || basemap === 'outdoors') return;
  map.addSource(TOPO_SOURCE_ID, {
    type: 'vector',
    url: TOPO_SOURCE_URL,
  });
  const contourBefore =
    basemap === 'satellite'
      ? undefined
      : firstExistingLayerId(map, TOPO_CONTOUR_BELOW);
  const labelBefore =
    basemap === 'satellite'
      ? undefined
      : firstExistingLayerId(map, TOPO_LABEL_BELOW);

  const minor: mapboxgl.LineLayerSpecification = {
    id: TOPO_CONTOUR_MINOR,
    type: 'line',
    source: TOPO_SOURCE_ID,
    'source-layer': 'contour',
    minzoom: TOPO_CONTOUR_MIN_ZOOM,
    filter: [...CONTOUR_MINOR_FILTER] as mapboxgl.FilterSpecification,
    paint: {
      'line-color': CONTOUR_MINOR_COLOR,
      'line-width': CONTOUR_MINOR_WIDTH as unknown as mapboxgl.ExpressionSpecification,
      'line-opacity': 0.55,
    },
    layout: { 'line-cap': 'butt' },
  };
  const index: mapboxgl.LineLayerSpecification = {
    id: TOPO_CONTOUR_INDEX,
    type: 'line',
    source: TOPO_SOURCE_ID,
    'source-layer': 'contour',
    minzoom: TOPO_CONTOUR_MIN_ZOOM,
    filter: [...CONTOUR_INDEX_FILTER] as mapboxgl.FilterSpecification,
    paint: {
      'line-color': CONTOUR_INDEX_COLOR,
      'line-width': CONTOUR_INDEX_WIDTH as unknown as mapboxgl.ExpressionSpecification,
      'line-opacity': 0.82,
    },
    layout: { 'line-cap': 'butt' },
  };
  if (contourBefore) {
    map.addLayer(minor, contourBefore);
    map.addLayer(index, contourBefore);
  } else {
    map.addLayer(minor);
    map.addLayer(index);
  }

  if (basemap !== 'satellite') {
    const labels: mapboxgl.SymbolLayerSpecification = {
      id: TOPO_CONTOUR_LABEL,
      type: 'symbol',
      source: TOPO_SOURCE_ID,
      'source-layer': 'contour',
      minzoom: TOPO_LABEL_MIN_ZOOM,
      filter: [...CONTOUR_INDEX_FILTER] as mapboxgl.FilterSpecification,
      layout: {
        'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'],
        'symbol-placement': 'line',
        'text-size': 11,
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
        'text-padding': 10,
        'text-max-angle': 25,
        'text-pitch-alignment': 'viewport',
      },
      paint: {
        'text-color': CONTOUR_LABEL_COLOR,
        'text-halo-color': CONTOUR_LABEL_HALO,
        'text-halo-width': 1.2,
      },
    };
    if (labelBefore) map.addLayer(labels, labelBefore);
    else map.addLayer(labels);
  }
}

function applyWebPathOverlay(map: mapboxgl.Map, on: boolean) {
  try {
    if (map.getLayer(PATH_LAYER_LINE)) map.removeLayer(PATH_LAYER_LINE);
    if (map.getLayer(PATH_LAYER_CASING)) map.removeLayer(PATH_LAYER_CASING);
    if (map.getSource(PATH_SOURCE_ID)) map.removeSource(PATH_SOURCE_ID);
  } catch {
    // Style may already have been swapped.
  }
  if (!on) return;
  map.addSource(PATH_SOURCE_ID, {
    type: 'vector',
    url: PATH_SOURCE_URL,
  });
  const before = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id;
  const filter = [...PATH_FILTER] as mapboxgl.FilterSpecification;
  const line: mapboxgl.LineLayerSpecification = {
    id: PATH_LAYER_LINE,
    type: 'line',
    source: PATH_SOURCE_ID,
    'source-layer': PATH_SOURCE_LAYER,
    minzoom: PATH_MIN_ZOOM,
    filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': colors.osmPath,
      'line-width': PATH_LINE_WIDTH as unknown as mapboxgl.ExpressionSpecification,
      'line-opacity': 0.9,
      'line-dasharray': [...PATH_LINE_DASHARRAY],
    },
  };
  if (before) map.addLayer(line, before);
  else map.addLayer(line);
}

function dropWebTerrain(map: mapboxgl.Map) {
  const hillId = 'terrain-hillshade';
  if (map.getLayer(hillId)) map.removeLayer(hillId);
  if (map.getTerrain()) map.setTerrain(null);
}

function puckElement(
  heading: number | null,
  mapBearing: number,
  sos: boolean
): HTMLDivElement {
  const size = 80;
  const root = document.createElement('div');
  root.style.cssText = `width:${size}px;height:${size}px;position:relative;pointer-events:none;overflow:visible;`;
  const rot =
    heading != null && Number.isFinite(heading)
      ? (((heading - mapBearing) % 360) + 360) % 360
      : null;
  if (rot != null) {
    const cone = document.createElement('div');
    cone.style.cssText = `position:absolute;left:50%;top:8px;width:0;height:0;margin-left:-16px;border-left:16px solid transparent;border-right:16px solid transparent;border-bottom:32px solid rgba(59,130,246,0.34);transform:rotate(${rot}deg);transform-origin:50% 32px;`;
    root.appendChild(cone);
    const chevron = document.createElement('div');
    chevron.style.cssText = `position:absolute;left:50%;top:14px;width:0;height:0;margin-left:-10px;border-left:10px solid transparent;border-right:10px solid transparent;border-bottom:22px solid ${colors.accent};transform:rotate(${rot}deg);transform-origin:50% 26px;`;
    root.appendChild(chevron);
  }
  const dot = document.createElement('div');
  const d = sos ? 14 : 11;
  dot.style.cssText = `position:absolute;left:50%;top:50%;width:${d}px;height:${d}px;margin-left:${-d / 2}px;margin-top:${-d / 2}px;border-radius:999px;background:${colors.accent};border:${sos ? 2.5 : 2}px solid ${sos ? colors.danger : '#F5F7FA'};box-sizing:border-box;`;
  root.appendChild(dot);
  return root;
}

function pinElement(opts: {
  label: string;
  colour: string;
  heading: number | null;
  stale?: boolean;
  self?: boolean;
  focused?: boolean;
  sos?: boolean;
  avatarUrl?: string | null;
  /** Name-and-distance line under the avatar. */
  caption?: string;
  /** Ring colour round the avatar (status at a glance). */
  ring?: string;
  onClick?: () => void;
  puck?: boolean;
  mapBearing?: number;
  cameraPitch?: number;
}): HTMLDivElement {
  if (opts.puck) {
    return puckElement(opts.heading, opts.mapBearing ?? 0, opts.sos === true);
  }
  const root = document.createElement('div');
  root.style.cssText = `position:relative;display:flex;flex-direction:column;align-items:center;width:44px;height:48px;justify-content:flex-end;opacity:${opts.stale ? 0.45 : 1};cursor:${opts.onClick ? 'pointer' : 'default'};`;
  if (opts.onClick) {
    root.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onClick?.();
    });
  }

  if (opts.sos) {
    const ring = document.createElement('div');
    ring.style.cssText = `position:absolute;bottom:0;width:42px;height:42px;border-radius:21px;border:3px solid ${colors.danger};box-sizing:border-box;animation:bt-sos-pulse 0.9s ease-in-out infinite alternate;`;
    root.appendChild(ring);
  } else if (opts.focused) {
    const ring = document.createElement('div');
    ring.style.cssText = `position:absolute;bottom:0;width:40px;height:40px;border-radius:20px;border:2px solid ${opts.colour};box-sizing:border-box;`;
    root.appendChild(ring);
  }

  if (opts.heading != null && !opts.stale) {
    const arrow = document.createElement('div');
    arrow.style.cssText = `width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:10px solid ${opts.colour};transform:rotate(${opts.heading}deg);margin-bottom:2px;`;
    root.appendChild(arrow);
  }

  if (opts.self) {
    const ring = document.createElement('div');
    ring.style.cssText =
      'width:36px;height:36px;border-radius:18px;border:3px solid #FFFFFF;display:flex;align-items:center;justify-content:center;background:#0E8A80;overflow:hidden;color:#0B0F14;font:700 11px/1 system-ui,sans-serif;';
    if (opts.avatarUrl) {
      const img = document.createElement('img');
      img.src = opts.avatarUrl;
      img.style.cssText = 'width:32px;height:32px;object-fit:cover;';
      ring.appendChild(img);
    } else {
      ring.textContent = opts.label || 'You';
    }
    root.appendChild(ring);
  } else {
    const pin = document.createElement('div');
    const border = opts.sos ? `4px solid ${colors.danger}` : `3px solid ${opts.ring ?? '#FFFFFF'}`;
    pin.style.cssText = `box-sizing:border-box;width:38px;height:38px;border-radius:19px;background:${opts.colour};border:${border};display:flex;align-items:center;justify-content:center;color:#0B0F14;font:700 11px/1 system-ui,sans-serif;overflow:hidden;`;
    if (opts.avatarUrl) {
      const img = document.createElement('img');
      img.src = opts.avatarUrl;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      pin.appendChild(img);
    } else {
      pin.textContent = opts.label;
    }
    root.appendChild(pin);
  }

  if (opts.caption) {
    const cap = document.createElement('div');
    cap.textContent = opts.caption;
    cap.style.cssText = `position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:2px;white-space:nowrap;padding:0 7px;height:18px;line-height:18px;border-radius:9px;background:#FFFFFF;color:${colors.text};font:600 11px/18px system-ui,sans-serif;`;
    root.appendChild(cap);
  }

  return root;
}

const MARKER_GLYPH: Record<MarkerType, string> = {
  hazard: '▲',
  water: '💧',
  camp: '⛺',
  viewpoint: '◎',
  meet_here: '📍',
  cars: 'P',
  summit: '▲',
  bail_out: '→',
};

function markerElement(
  type: MarkerType,
  onClick?: () => void,
  imageUrl?: string | null
): HTMLDivElement {
  const el = document.createElement('div');
  const colour = markerColors[type];
  el.style.cssText = `width:26px;height:26px;border-radius:8px;background:${colour};border:2px solid #FFFFFF;display:flex;align-items:center;justify-content:center;font:700 12px/1 system-ui,sans-serif;color:#0B0F14;cursor:pointer;overflow:hidden;background-size:cover;background-position:center;`;
  if (imageUrl) {
    el.style.backgroundImage = `url(${imageUrl})`;
    el.textContent = '';
  } else {
    el.textContent = MARKER_GLYPH[type];
  }
  el.title = type;
  if (onClick) el.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}

const SNAP_TAP_PAD_PX = 36;

function queryRenderedPathFeatures(
  map: mapboxgl.Map,
  point: { x: number; y: number }
): PathFeature[] {
  const pad = SNAP_TAP_PAD_PX;
  const bbox: [mapboxgl.PointLike, mapboxgl.PointLike] = [
    [point.x - pad, point.y - pad],
    [point.x + pad, point.y + pad],
  ];
  const layerIds = (map.getStyle()?.layers ?? [])
    .map((layer) => layer.id)
    .filter(
      (id) =>
        /path|foot|bridle|track|steps|pedestrian|trail|cycle|street|minor|road/i.test(id) &&
        !/label|text|icon|hatch/.test(id)
    );
  const overlayIds = layerIds.filter((id) => id.includes('bt-osm-paths'));
  let hits: mapboxgl.MapboxGeoJSONFeature[] = [];
  try {
    if (overlayIds.length) {
      hits = map.queryRenderedFeatures(bbox, { layers: overlayIds });
    }
    if (hits.length === 0 && layerIds.length) {
      hits = map.queryRenderedFeatures(bbox, { layers: layerIds });
    }
  } catch {
    hits = [];
  }
  if (hits.length === 0) hits = map.queryRenderedFeatures(bbox);
  return hits.map((feature) => ({
    id: feature.id,
    layer: feature.layer?.id,
    geometry: feature.geometry,
    properties: feature.properties,
  }));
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
  const hostRef = useRef<View>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const trailIdsRef = useRef<string[]>([]);
  const gpxIdsRef = useRef<string[]>([]);
  const didFitRef = useRef(false);
  const [styleEpoch, setStyleEpoch] = useState(0);
  const onPressRef = useRef(onPressBuddy);
  onPressRef.current = onPressBuddy;
  const onPressMarkerRef = useRef(onPressMarker);
  onPressMarkerRef.current = onPressMarker;
  const onPressCommunityRef = useRef(onPressCommunityMarker);
  onPressCommunityRef.current = onPressCommunityMarker;
  const onPressMapRef = useRef(onPressMap);
  onPressMapRef.current = onPressMap;
  const snapDraftTapsRef = useRef(snapDraftTaps);
  snapDraftTapsRef.current = snapDraftTaps;
  const onPressDraftRef = useRef(onPressDraftWaypoint);
  onPressDraftRef.current = onPressDraftWaypoint;
  const onMoveDraftStopRef = useRef(onMoveDraftStop);
  onMoveDraftStopRef.current = onMoveDraftStop;
  const onUserPanRef = useRef(onUserPan);
  onUserPanRef.current = onUserPan;
  const terrainRef = useRef(terrain3d);
  terrainRef.current = terrain3d;
  const showPathsRef = useRef(showPaths);
  showPathsRef.current = showPaths;
  const showTopoRef = useRef(showTopo);
  showTopoRef.current = showTopo;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const followSelfRef = useRef(followSelf);
  followSelfRef.current = followSelf;
  const draftRef = useRef(draftRoute);
  draftRef.current = draftRoute;
  const inspect3d = terrain3d && !followSelf;
  const [pitchUi, setPitchUi] = useState(terrain3d ? INSPECT_PITCH : 0);
  const [headingUi, setHeadingUi] = useState(0);
  const [zoomUi, setZoomUi] = useState(terrain3d ? 14 : 13.5);
  const prevTerrain3dRef = useRef(terrain3d);
  const prevFollowRef = useRef(followSelf);
  const followTerrainRef = useRef(terrain3d);
  const followZoomRef = useRef(terrain3d ? TERRAIN_ZOOM : FOLLOW_ZOOM_2D);
  const cameraHoldUntilRef = useRef(0);
  const skipStyleSwapRef = useRef(true);
  const token = getMapboxToken();

  useEffect(() => {
    if (!token || !self) return;
    ensureCss();
    mapboxgl.accessToken = token;

    const node = hostRef.current as unknown as HTMLElement | null;
    if (!node) return;

    const map = new mapboxgl.Map({
      container: node,
      style: styleURLFor(basemap),
      center: [self.lng, self.lat],
      zoom: terrain3d
        ? followSelf
          ? TERRAIN_ZOOM
          : 14
        : followSelf
          ? FOLLOW_ZOOM_2D
          : 13.5,
      attributionControl: true,
      pitch: terrain3d ? (followSelf ? TERRAIN_PITCH : INSPECT_PITCH) : 0,
    });
    map.addControl(new mapboxgl.NavigationControl({ showCompass: true }), 'top-right');
    map.on('click', (e) => {
      const press = onPressMapRef.current;
      if (!press) return;
      if (!snapDraftTapsRef.current) {
        press(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      const snapped = snapPointToPathFeatures(
        [e.lngLat.lng, e.lngLat.lat],
        queryRenderedPathFeatures(map, e.point)
      );
      const [lng, lat] = snapped ?? [e.lngLat.lng, e.lngLat.lat];
      press(lat, lng);
    });
    map.on('dragstart', () => onUserPanRef.current?.());
    const onMove = () => {
      setPitchUi(Math.round(map.getPitch()));
      setHeadingUi(Math.round(map.getBearing()));
      setZoomUi(Math.round(map.getZoom() * 10) / 10);
    };
    map.on('move', onMove);
    map.on('zoomend', (e) => {
      if (e.originalEvent) {
        followZoomRef.current = clampTerrainZoom(map.getZoom());
      }
    });
    map.on('load', () => {
      if (basemapRef.current === 'outdoors') applyTrailmatesStyle(map);
      applyWebTerrain(map, terrainRef.current, basemapRef.current);
      applyWebTopoOverlay(map, showTopoRef.current, basemapRef.current);
      applyWebPathOverlay(map, showPathsRef.current);
      setStyleEpoch((n) => n + 1);
    });
    mapRef.current = map;
    didFitRef.current = false;
    skipStyleSwapRef.current = true;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      trailIdsRef.current = [];
      gpxIdsRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [token, !!self]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (skipStyleSwapRef.current) {
      skipStyleSwapRef.current = false;
      return;
    }
    map.setStyle(styleURLFor(basemap));
    const onLoad = () => {
      if (basemapRef.current === 'outdoors') applyTrailmatesStyle(map);
      applyWebTerrain(map, terrainRef.current, basemapRef.current);
      applyWebTopoOverlay(map, showTopoRef.current, basemapRef.current);
      applyWebPathOverlay(map, showPathsRef.current);
      setStyleEpoch((n) => n + 1);
    };
    map.once('style.load', onLoad);
    return () => {
      map.off('style.load', onLoad);
    };
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    applyWebPathOverlay(map, showPaths);
  }, [showPaths]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    applyWebTopoOverlay(map, showTopo, basemapRef.current);
  }, [showTopo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const wasOn = prevTerrain3dRef.current;
    prevTerrain3dRef.current = terrain3d;
    if (terrain3d) {
      applyWebTerrain(map, true, basemap);
    }
    applyWebPathOverlay(map, showPathsRef.current);
    map.setMinZoom(0);
    map.setMaxZoom(22);
    if (terrain3d && !wasOn) {
      if (!followSelfRef.current) {
        const draft = draftRef.current;
        const last = draft.length > 0 ? draft[draft.length - 1] : null;
        const z = clampInspectZoom(map.getZoom() < 12 ? 13.5 : map.getZoom());
        followZoomRef.current = z;
        map.easeTo({
          ...(last
            ? { center: last }
            : self
              ? { center: [self.lng, self.lat] }
              : {}),
          zoom: z,
          pitch: INSPECT_PITCH,
          duration: 700,
        });
        didFitRef.current = true;
      }
      return;
    }
    if (!terrain3d && wasOn) {
      const flattenExag = setTimeout(() => {
        const live = mapRef.current;
        if (!live || terrainRef.current) return;
        applyWebTerrain(live, false, basemap);
      }, 520);
      const dropId = setTimeout(() => {
        const live = mapRef.current;
        if (!live || terrainRef.current) return;
        dropWebTerrain(live);
      }, 900);
      if (followSelfRef.current) {
        return () => {
          clearTimeout(flattenExag);
          clearTimeout(dropId);
        };
      }
      setPitchUi(0);
      const selfPos = self;
      map.easeTo({
        ...(selfPos ? { center: [selfPos.lng, selfPos.lat] } : {}),
        pitch: 0,
        bearing: 0,
        zoom: followZoomRef.current,
        duration: 480,
      });
      didFitRef.current = true;
      return () => {
        clearTimeout(flattenExag);
        clearTimeout(dropId);
      };
    }
  }, [terrain3d, basemap, lockCamera, focusCoord, self]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || lockCamera) return;

    const flyTo = (lng: number, lat: number) => {
      const fly = () => {
        map.flyTo({ center: [lng, lat], zoom: 15.2, duration: 900 });
        didFitRef.current = true;
      };
      if (map.isStyleLoaded()) fly();
      else map.once('load', fly);
    };

    if (focusCoord) {
      flyTo(focusCoord.lng, focusCoord.lat);
      return;
    }

    if (!self || !focusUserId) return;
    const buddy = buddies.find((b) => b.membership.userId === focusUserId);
    const target = buddy?.position ?? (focusUserId === self.userId ? self : null);
    if (!target) return;
    flyTo(target.lng, target.lat);
  }, [focusUserId, focusNonce, focusCoord, buddies, self, lockCamera]);

  // A place the user asked for. Works while planning (lockCamera).
  const flyNonce = flyToTarget?.nonce ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToTarget) return;
    const { lat, lng, zoom } = flyToTarget;
    const go = () => {
      map.flyTo({ center: [lng, lat], zoom: zoom ?? 14, duration: 900 });
      didFitRef.current = true;
    };
    if (map.isStyleLoaded()) go();
    else map.once('load', go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !followSelf || lockCamera || focusCoord || !self) {
      prevFollowRef.current = followSelf;
      followTerrainRef.current = terrain3d;
      return;
    }
    if (focusUserId && focusUserId !== self.userId) {
      prevFollowRef.current = followSelf;
      followTerrainRef.current = terrain3d;
      return;
    }
    const go = () => {
      const entering3d = terrain3d && !followTerrainRef.current;
      const leaving3d = !terrain3d && followTerrainRef.current;
      followTerrainRef.current = terrain3d;
      const startingFollow = !prevFollowRef.current;
      prevFollowRef.current = followSelf;
      if (startingFollow) {
        const def = terrain3d ? TERRAIN_ZOOM : FOLLOW_ZOOM_2D;
        followZoomRef.current = def;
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
          : self.heading != null && self.heading >= 0
            ? self.heading
            : undefined;
      if (leaving3d) {
        setPitchUi(0);
        map.easeTo({
          center: [self.lng, self.lat],
          pitch: 0,
          zoom,
          duration: 520,
        });
        didFitRef.current = true;
        return;
      }
      const look = terrain3d
        ? terrainLookAt({ ...self, heading: yaw ?? null }, { zoom })
        : {
            lat: self.lat,
            lng: self.lng,
            heading: yaw ?? map.getBearing(),
            zoom,
            pitch: 0,
          };
      map.easeTo({
        center: [look.lng, look.lat],
        zoom,
        bearing: look.heading ?? map.getBearing(),
        pitch: look.pitch,
        duration: entering3d || startingFollow ? 700 : 160,
      });
      didFitRef.current = true;
    };
    if (map.isStyleLoaded()) go();
    else map.once('load', go);
  }, [followSelf, lockCamera, focusCoord, focusUserId, self?.lat, self?.lng, self?.heading, followHeading, terrain3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !self) return;

    const syncTrails = () => {
      const nextIds = new Set(trails.map((t) => t.id));
      for (const id of trailIdsRef.current) {
        if (nextIds.has(id)) continue;
        if (map.getLayer(`trail-line-${id}`)) map.removeLayer(`trail-line-${id}`);
        if (map.getSource(`trail-${id}`)) map.removeSource(`trail-${id}`);
      }

      for (const trail of trails) {
        const sourceId = `trail-${trail.id}`;
        const layerId = `trail-line-${trail.id}`;
        const data: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: trail.coordinates },
        };
        const colour = trail.isSelf ? colors.trailSelf : trail.colour;
        const width = trail.isSelf ? 5 : 3;
        const existing = map.getSource(sourceId) as mapboxgl.GeoJSONSource | undefined;
        if (existing) {
          existing.setData(data);
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, 'line-color', colour);
            map.setPaintProperty(layerId, 'line-width', width);
            map.setPaintProperty(layerId, 'line-opacity', 0.92);
            if (!trail.isSelf) map.setPaintProperty(layerId, 'line-dasharray', [1.2, 1.6]);
          }
        } else {
          map.addSource(sourceId, { type: 'geojson', data });
          map.addLayer({
            id: layerId,
            type: 'line',
            source: sourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': colour,
              'line-width': width,
              'line-opacity': 0.92,
              ...(trail.isSelf ? {} : { 'line-dasharray': [1.2, 1.6] }),
            },
          });
        }
      }
      trailIdsRef.current = trails.map((t) => t.id);

      const nextGpx = new Set(gpxTracks.map((t) => t.id));
      for (const id of gpxIdsRef.current) {
        if (nextGpx.has(id)) continue;
        if (map.getLayer(`gpx-line-${id}`)) map.removeLayer(`gpx-line-${id}`);
        if (map.getLayer(`gpx-casing-${id}`)) map.removeLayer(`gpx-casing-${id}`);
        if (map.getSource(`gpx-${id}`)) map.removeSource(`gpx-${id}`);
      }
      for (const track of gpxTracks) {
        const sourceId = `gpx-${track.id}`;
        const casingId = `gpx-casing-${track.id}`;
        const layerId = `gpx-line-${track.id}`;
        const active = activeGpxTrackId === track.id;
        const data: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: track.coordinates },
        };
        const existing = map.getSource(sourceId) as mapboxgl.GeoJSONSource | undefined;
        if (existing) {
          existing.setData(data);
          if (map.getLayer(casingId)) {
            map.setPaintProperty(casingId, 'line-color', colors.routeCasing);
            map.setPaintProperty(casingId, 'line-width', active ? 9 : 7);
          }
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, 'line-color', active ? colors.routeFollow : colors.routeIdle);
            map.setPaintProperty(layerId, 'line-width', active ? 5 : 3.5);
            map.setPaintProperty(layerId, 'line-opacity', active ? 0.98 : 0.88);
          }
        } else {
          map.addSource(sourceId, { type: 'geojson', data });
          map.addLayer({
            id: casingId,
            type: 'line',
            source: sourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': colors.routeCasing,
              'line-width': active ? 9 : 7,
              'line-opacity': 0.9,
            },
          });
          map.addLayer({
            id: layerId,
            type: 'line',
            source: sourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': active ? colors.routeFollow : colors.routeIdle,
              'line-width': active ? 5 : 3.5,
              'line-opacity': active ? 0.98 : 0.88,
            },
          });
        }
      }
      gpxIdsRef.current = gpxTracks.map((t) => t.id);

      const draftSourceId = 'draft-route';
      const draftCasingId = 'draft-route-casing';
      const draftLayerId = 'draft-route-line';
      if (draftRoute.length >= 2) {
        const data: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: draftRoute },
        };
        const existing = map.getSource(draftSourceId) as mapboxgl.GeoJSONSource | undefined;
        if (existing) {
          existing.setData(data);
        } else {
          map.addSource(draftSourceId, { type: 'geojson', data });
          map.addLayer({
            id: draftCasingId,
            type: 'line',
            source: draftSourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': colors.routeCasing,
              'line-width': 8,
              'line-opacity': 0.9,
            },
          });
          map.addLayer({
            id: draftLayerId,
            type: 'line',
            source: draftSourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': colors.route,
              'line-width': 4,
              'line-opacity': 0.98,
              'line-dasharray': [2, 1.5],
            },
          });
        }
      } else {
        if (map.getLayer(draftLayerId)) map.removeLayer(draftLayerId);
        if (map.getLayer(draftCasingId)) map.removeLayer(draftCasingId);
        if (map.getSource(draftSourceId)) map.removeSource(draftSourceId);
      }
    };

    if (map.isStyleLoaded()) {
      syncTrails();
    } else {
      map.once('load', syncTrails);
    }

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const m of markers) {
      markersRef.current.push(
        new mapboxgl.Marker({
          element: markerElement(m.type, () => onPressMarkerRef.current?.(m), m.imageUrl),
          anchor: 'center',
        })
          .setLngLat([m.lng, m.lat])
          .addTo(map)
      );
    }

    for (const m of communityMarkers) {
      const el = markerElement(m.type, () => onPressCommunityRef.current?.(m), m.imageUrl);
      el.style.outline = `2px solid ${colors.accent}`;
      markersRef.current.push(
        new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat([m.lng, m.lat]).addTo(map)
      );
    }

    for (const buddy of buddies) {
      if (!buddy.position) continue;
      const colour = pinColor(memberIndex(buddy.membership.userId));
      const userId = buddy.membership.userId;
      const person = {
        name: buddy.membership.displayName,
        distanceM: buddy.distanceM,
        isStale: buddy.isStale,
        ageMs: buddy.ageMs,
        statusLabel: buddy.membership.status ? memberStatusLabel(buddy.membership.status) : null,
      };
      markersRef.current.push(
        new mapboxgl.Marker({
          element: pinElement({
            label: initials(buddy.membership.displayName),
            colour,
            heading: buddy.position.heading,
            stale: buddy.isStale,
            focused: focusUserId === userId && sosUserId !== userId,
            sos: sosUserId === userId,
            avatarUrl: buddy.membership.avatarUrl,
            caption: pinLabel(person),
            ring: PIN_RING_COLOR[pinRing(person, sosUserId === userId)],
            onClick: () => onPressRef.current?.(userId),
          }),
          anchor: 'bottom',
        })
          .setLngLat([buddy.position.lng, buddy.position.lat])
          .addTo(map)
      );
    }

    (draftStops ?? draftRoute).forEach(([lng, lat], i) => {
      const selected = selectedDraftIndex === i;
      const el = document.createElement('button');
      el.type = 'button';
      if (draftStops) {
        // Numbered stop pins: big enough to hit with a thumb.
        el.setAttribute('aria-label', selected ? `Selected stop ${i + 1}` : `Stop ${i + 1}`);
        el.textContent = String(i + 1);
        el.style.width = selected ? '32px' : '26px';
        el.style.height = selected ? '32px' : '26px';
        el.style.color = '#fff';
        el.style.font = '700 13px system-ui, sans-serif';
        el.style.lineHeight = '1';
        el.style.borderRadius = '999px';
        el.style.border = selected ? '3px solid #fff' : `2px solid ${colors.routeCasing}`;
        el.style.background = selected ? colors.accent : i === 0 ? '#15803D' : colors.routeIdle;
      } else {
        el.setAttribute('aria-label', selected ? `Selected waypoint ${i + 1}` : `Waypoint ${i + 1}`);
        el.style.width = selected ? '16px' : '12px';
        el.style.height = selected ? '16px' : '12px';
        el.style.borderRadius = '999px';
        el.style.border = selected ? '3px solid #fff' : `2px solid ${colors.routeCasing}`;
        el.style.background = selected ? colors.accent : colors.route;
      }
      el.style.padding = '0';
      el.style.cursor = 'pointer';
      // Letting go after a drag also fires a click on the pin: not a tap.
      let draggedAt = 0;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - draggedAt < 400) return;
        onPressDraftRef.current?.(i);
      });
      const canDrag = !!draftStops && !!onMoveDraftStopRef.current;
      const marker = new mapboxgl.Marker({ element: el, anchor: 'center', draggable: canDrag })
        .setLngLat([lng, lat])
        .addTo(map);
      if (canDrag) {
        el.style.cursor = 'grab';
        marker.on('dragend', () => {
          draggedAt = Date.now();
          const at = marker.getLngLat();
          onMoveDraftStopRef.current?.(i, at.lat, at.lng);
        });
      }
      markersRef.current.push(marker);
    });

    if (!hideSelf) markersRef.current.push(
      new mapboxgl.Marker({
        element: pinElement({
          label: initials(selfDisplayName ?? 'You'),
          colour: colors.text,
          heading: self.heading,
          self: true,
          avatarUrl: selfAvatarUrl,
          puck: terrain3d,
          mapBearing: map.getBearing(),
          cameraPitch: map.getPitch(),
          sos: sosUserId === 'self',
        }),
        anchor: terrain3d ? 'center' : 'bottom',
      })
        .setLngLat([self.lng, self.lat])
        .addTo(map)
    );

    if (!didFitRef.current && !focusUserId && !followSelf) {
      map.fitBounds(boundsFor(self, buddies), {
        padding: { top: 100, bottom: 180, left: 48, right: 48 },
        duration: lockCamera ? 0 : 600,
        pitch: terrain3d ? (followSelf ? TERRAIN_PITCH : INSPECT_PITCH) : 0,
      });
      didFitRef.current = true;
    } else if (lockCamera) {
      // Keep user pan while planning — don't re-fit on GPS / party updates.
    }
  }, [self, buddies, markers, communityMarkers, trails, gpxTracks, activeGpxTrackId, draftRoute, selectedDraftIndex, focusUserId, sosUserId, selfAvatarUrl, selfDisplayName, lockCamera, followSelf, terrain3d, styleEpoch, pitchUi]);

  if (!self) {
    return (
      <View style={[styles.fill, styles.empty, style]}>
        <Text style={styles.emptyText}>Waiting for your first fix…</Text>
      </View>
    );
  }

  return (
    <View style={[styles.fill, style]}>
      <View ref={hostRef} collapsable={false} style={styles.fill} />
      {followSelf || terrain3d ? (
        <View
          pointerEvents="box-none"
          style={[styles.orbitStack, followSelf && !inspect3d ? styles.zoomStackNav : null]}
        >
          {inspect3d ? (
            <InspectCameraPad
              headingDeg={headingUi}
              pitch={pitchUi}
              zoom={zoomUi}
              zoomMin={11}
              zoomMax={TERRAIN_ZOOM_MAX}
              onRotate={(delta) => {
                const map = mapRef.current;
                if (!map) return;
                map.easeTo({
                  bearing: wrapHeading(map.getBearing() + delta),
                  duration: 320,
                });
              }}
              onPitch={(delta) => {
                const map = mapRef.current;
                if (!map) return;
                const pitch = clampInspectPitch(map.getPitch() + delta);
                setPitchUi(pitch);
                map.easeTo({ pitch, duration: 320 });
              }}
              onZoom={(delta) => {
                const map = mapRef.current;
                if (!map) return;
                const z = clampInspectZoom(map.getZoom() + delta);
                setZoomUi(z);
                map.easeTo({ zoom: z, duration: 280 });
              }}
              onResetNorth={() => {
                mapRef.current?.easeTo({ bearing: 0, duration: 320 });
              }}
            />
          ) : (
            <View style={styles.zoomCol}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
                disabled={zoomUi >= TERRAIN_ZOOM_MAX - 0.05}
                onPress={() => {
                  const map = mapRef.current;
                  if (!map) return;
                  const next = clampTerrainZoom(
                    (followSelf ? followZoomRef.current : map.getZoom()) + ZOOM_STEP
                  );
                  followZoomRef.current = next;
                  setZoomUi(next);
                  if (followSelf && terrain3d && self && !lockCamera && !focusCoord) {
                    const look = terrainLookAt(self, { zoom: next });
                    map.easeTo({
                      center: [look.lng, look.lat],
                      zoom: next,
                      bearing: look.heading ?? map.getBearing(),
                      pitch: look.pitch,
                      duration: 280,
                    });
                    return;
                  }
                  map.easeTo({ zoom: next, duration: 280 });
                }}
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
                onPress={() => {
                  const map = mapRef.current;
                  if (!map) return;
                  const next = clampTerrainZoom(
                    (followSelf ? followZoomRef.current : map.getZoom()) - ZOOM_STEP
                  );
                  followZoomRef.current = next;
                  setZoomUi(next);
                  if (followSelf && terrain3d && self && !lockCamera && !focusCoord) {
                    const look = terrainLookAt(self, { zoom: next });
                    map.easeTo({
                      center: [look.lng, look.lat],
                      zoom: next,
                      bearing: look.heading ?? map.getBearing(),
                      pitch: look.pitch,
                      duration: 280,
                    });
                    return;
                  }
                  map.easeTo({ zoom: next, duration: 280 });
                }}
                style={({ pressed }) => [
                  styles.zoomBtn,
                  zoomUi <= TERRAIN_ZOOM_MIN + 0.05 && styles.zoomBtnDisabled,
                  pressed && styles.zoomBtnPressed,
                ]}
              >
                <Ionicons name="remove" size={22} color={colors.text} />
              </Pressable>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 320, width: '100%' },
  orbitStack: {
    position: 'absolute',
    left: 12,
    top: '32%',
    zIndex: 4,
  },
  zoomStackNav: {
    top: 'auto',
    bottom: '28%',
  },
  zoomCol: { gap: 8 },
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
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  emptyText: { color: colors.textFaint, fontSize: 15 },
});
