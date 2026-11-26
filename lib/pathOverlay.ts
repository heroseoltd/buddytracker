/**
 * OSM footpaths / tracks drawn on top of the basemap (AllTrails-style).
 * Data is Mapbox Streets v8 — the same source snap-to-path already queries.
 */

export const PATH_SOURCE_ID = 'bt-osm-paths';
export const PATH_SOURCE_URL = 'mapbox://mapbox.mapbox-streets-v8';
export const PATH_SOURCE_LAYER = 'road';
export const PATH_LAYER_CASING = 'bt-osm-paths-casing';
export const PATH_LAYER_LINE = 'bt-osm-paths-line';
export const PATH_MIN_ZOOM = 11;

/** Paths and tracks, not urban sidewalks / ski pistes. */
export const PATH_FILTER = [
  'all',
  ['in', ['get', 'class'], ['literal', ['path', 'track']]],
  [
    '!',
    [
      'in',
      ['get', 'type'],
      ['literal', ['sidewalk', 'crossing', 'piste', 'corridor']],
    ],
  ],
] as const;

export const PATH_LINE_WIDTH = [
  'interpolate',
  ['linear'],
  ['zoom'],
  11,
  0.9,
  13,
  1.15,
  15,
  1.4,
  17,
  1.7,
] as const;

/** Round caps + a zero-length dash draws dots, not dashes. Units are line-widths. */
export const PATH_LINE_DASHARRAY = [0, 2.1] as const;
