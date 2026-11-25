/**
 * Extra contours on satellite / hybrid. The Trailmates Outdoors skin already
 * restyles woods and contours on the base map, so we don't stack another copy.
 */

export const TOPO_SOURCE_ID = 'bt-topo';
export const TOPO_SOURCE_URL = 'mapbox://mapbox.mapbox-terrain-v2';

export const TOPO_CONTOUR_MINOR = 'bt-topo-contour-minor';
export const TOPO_CONTOUR_INDEX = 'bt-topo-contour-index';
export const TOPO_CONTOUR_LABEL = 'bt-topo-contour-label';

export const TOPO_CONTOUR_MIN_ZOOM = 11;
export const TOPO_LABEL_MIN_ZOOM = 13;
export const TOPO_CONTOUR_BELOW = [
  'tunnel-minor-case',
  'road-path-trail',
  'road-label',
] as const;
export const TOPO_LABEL_BELOW = ['road-label', 'waterway-label'] as const;

export const CONTOUR_MINOR_FILTER = [
  'in',
  ['get', 'index'],
  ['literal', [1, 2]],
] as const;

export const CONTOUR_INDEX_FILTER = [
  'in',
  ['get', 'index'],
  ['literal', [5, 10]],
] as const;

export const LANDCOVER_FILL_COLOR = [
  'match',
  ['get', 'class'],
  'wood',
  'hsl(118, 32%, 36%)',
  'scrub',
  'hsl(88, 28%, 44%)',
  'grass',
  'hsl(88, 30%, 52%)',
  'crop',
  'hsl(72, 34%, 58%)',
  'snow',
  'hsl(205, 32%, 92%)',
  'hsl(98, 26%, 48%)',
] as const;

export const CONTOUR_MINOR_WIDTH = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  0.55,
  14,
  0.75,
  17,
  1,
] as const;

export const CONTOUR_INDEX_WIDTH = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  1.05,
  14,
  1.45,
  17,
  1.9,
] as const;

export const CONTOUR_MINOR_COLOR = '#C4A574';
export const CONTOUR_INDEX_COLOR = '#8D6E4F';
export const CONTOUR_LABEL_COLOR = '#6B5138';
export const CONTOUR_LABEL_HALO = 'hsla(42, 40%, 96%, 0.92)';
