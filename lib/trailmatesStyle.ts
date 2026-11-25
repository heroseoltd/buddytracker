/**
 * Trailmates hiking style — a paint skin on Mapbox Outdoors v12.
 *
 * AllTrails publishes a private Studio style. We keep `outdoors-v12` as the
 * style URL (same sources, so offline packs still match) and restyle the
 * layers that make a map read as a trail sheet: paper ground, woods that
 * don't vanish at walk zoom, brown contours, muted stock path dashes.
 */
import {
  CONTOUR_INDEX_COLOR,
  CONTOUR_LABEL_COLOR,
  CONTOUR_LABEL_HALO,
  CONTOUR_MINOR_COLOR,
  LANDCOVER_FILL_COLOR,
} from './topoOverlay.ts';

export const TRAILMATES_PAPER = 'hsl(38, 24%, 84%)';

/** Stock Outdoors fades this to 0 by z12. Keep woods on the hill. */
export const TRAILMATES_LANDCOVER_OPACITY = [
  'interpolate',
  ['linear'],
  ['zoom'],
  8,
  0.7,
  12,
  0.48,
  15,
  0.34,
  17,
  0.2,
] as const;

export const TRAILMATES_HILLSHADE_COLOR = [
  'interpolate',
  ['linear'],
  ['zoom'],
  14,
  [
    'match',
    ['get', 'class'],
    'shadow',
    'hsla(38, 24%, 16%, 0.18)',
    'hsla(42, 28%, 96%, 0.1)',
  ],
  17,
  [
    'match',
    ['get', 'class'],
    'shadow',
    'hsla(38, 24%, 16%, 0.06)',
    'hsla(42, 28%, 96%, 0.04)',
  ],
] as const;

export const TRAILMATES_CONTOUR_OPACITY = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  ['match', ['get', 'index'], [1, 2], 0.42, 0.72],
  14,
  ['match', ['get', 'index'], [1, 2], 0.55, 0.84],
] as const;

export const TRAILMATES_CONTOUR_WIDTH = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  ['match', ['get', 'index'], [1, 2], 0.55, 1.1],
  16,
  ['match', ['get', 'index'], [1, 2], 0.9, 1.8],
] as const;

export const TRAILMATES_CONTOUR_COLOR = [
  'match',
  ['get', 'index'],
  [1, 2],
  CONTOUR_MINOR_COLOR,
  CONTOUR_INDEX_COLOR,
] as const;

/** White dashed "trails" in Outdoors — we draw coral dotted paths instead. */
export const TRAILMATES_MUTE_PATH_LAYERS = [
  'road-path-trail',
  'tunnel-path-trail',
  'bridge-path-trail',
] as const;

type StyleMutator = {
  getLayer: (id: string) => unknown;
  setPaintProperty: (id: string, property: string, value: unknown) => void;
};

/** Apply the Trailmates skin to a loaded Outdoors v12 style. */
export function applyTrailmatesStyle(map: StyleMutator): void {
  const paint: Record<string, Record<string, unknown>> = {
    land: { 'background-color': TRAILMATES_PAPER },
    landcover: {
      'fill-color': LANDCOVER_FILL_COLOR,
      'fill-opacity': TRAILMATES_LANDCOVER_OPACITY,
      'fill-antialias': false,
    },
    hillshade: { 'fill-color': TRAILMATES_HILLSHADE_COLOR },
    'contour-line': {
      'line-color': TRAILMATES_CONTOUR_COLOR,
      'line-width': TRAILMATES_CONTOUR_WIDTH,
      'line-opacity': TRAILMATES_CONTOUR_OPACITY,
    },
    'contour-label': {
      'text-color': CONTOUR_LABEL_COLOR,
      'text-halo-color': CONTOUR_LABEL_HALO,
    },
  };
  for (const [layerId, props] of Object.entries(paint)) {
    if (!map.getLayer(layerId)) continue;
    for (const [property, value] of Object.entries(props)) {
      try {
        map.setPaintProperty(layerId, property, value);
      } catch {
        // Layer exists but doesn't take this paint property.
      }
    }
  }
  for (const id of TRAILMATES_MUTE_PATH_LAYERS) {
    if (!map.getLayer(id)) continue;
    try {
      map.setPaintProperty(id, 'line-opacity', 0);
    } catch {
      // ignore
    }
  }
}
