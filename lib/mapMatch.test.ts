import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appendAlongPath,
  footpathPreference,
  lineFollowsTaps,
  meanDistanceToLine,
  nearestOnLine,
  routeFollowsTaps,
  sliceLine,
  snapPointToPathFeatures,
  type LngLat,
} from './mapMatch.ts';

test('footpathPreference ranks footways above roads', () => {
  assert.ok(footpathPreference('path', 'footway') > footpathPreference('street', 'residential'));
  assert.ok(footpathPreference('path', 'bridleway') > footpathPreference('primary', 'primary'));
  assert.ok(footpathPreference('track', 'track') > footpathPreference('trunk', 'trunk'));
  assert.equal(footpathPreference('motorway', 'motorway'), 0);
});

test('meanDistanceToLine is small for a path under the taps, large for a road detour', () => {
  const taps: LngLat[] = [
    [-3.0, 54.0],
    [-3.001, 54.001],
    [-3.002, 54.002],
  ];
  const path: LngLat[] = [
    [-3.0, 54.0],
    [-3.001, 54.001],
    [-3.002, 54.002],
  ];
  const road: LngLat[] = [
    [-3.02, 54.0],
    [-3.021, 54.001],
    [-3.022, 54.002],
  ];
  const onPath = meanDistanceToLine(taps, path);
  const onRoad = meanDistanceToLine(taps, road);
  assert.ok(onPath < 5, `path error ${onPath}`);
  assert.ok(onRoad > 100, `road error ${onRoad}`);
  assert.ok(onPath < 32, 'path match would be accepted');
  assert.ok(onRoad > 32, 'road detour would be rejected');
});

test('nearestOnLine projects onto a segment', () => {
  const line: LngLat[] = [
    [-3, 54],
    [-3, 54.002],
  ];
  const hit = nearestOnLine([-3.0003, 54.001], line);
  assert.ok(hit.distM < 30);
  assert.ok(hit.coord[1] > 54.0005 && hit.coord[1] < 54.0015);
});

test('sliceLine follows a path between two hits', () => {
  const line: LngLat[] = [
    [0, 0],
    [0, 0.001],
    [0, 0.002],
    [0, 0.003],
  ];
  const from = nearestOnLine([0, 0.0005], line);
  const to = nearestOnLine([0, 0.0025], line);
  const slice = sliceLine(line, from, to);
  assert.ok(slice.length >= 2);
  assert.ok(slice[0][1] < slice[slice.length - 1][1]);
  const back = sliceLine(line, to, from);
  assert.ok(back[0][1] > back[back.length - 1][1]);
});

test('appendAlongPath follows the line between two taps', () => {
  const line: LngLat[] = [
    [0, 0],
    [0, 0.001],
    [0, 0.002],
    [0, 0.003],
    [0, 0.004],
  ];
  const existing: LngLat[] = [[0, 0.0002]];
  const next = appendAlongPath(existing, line, [0, 0.0036]);
  assert.ok(next.length >= 2);
  assert.ok(next[0][1] < next[next.length - 1][1]);
  assert.ok(next[next.length - 1][1] > 0.003);
});

test('snapPointToPathFeatures prefers a nearby footway over a road', () => {
  const tap: LngLat = [-3.0001, 54.001];
  const snapped = snapPointToPathFeatures(tap, [
    {
      properties: { class: 'path', type: 'footway' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-3, 54],
          [-3, 54.002],
        ],
      },
    },
    {
      properties: { class: 'primary', type: 'primary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-3.002, 54],
          [-3.002, 54.002],
        ],
      },
    },
  ]);
  assert.ok(snapped);
  assert.ok(Math.abs(snapped[0] - -3) < 0.0002);
});

test('snapPointToPathFeatures ignores contour-like unlabeled lines', () => {
  const tap: LngLat = [0, 0.001];
  const snapped = snapPointToPathFeatures(tap, [
    {
      layer: 'contour',
      properties: { ele: 250 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0, 0.002],
        ],
      },
    },
  ]);
  assert.equal(snapped, null);
});

test('snapPointToPathFeatures leaves the tap when the nearest path is kilometres away', () => {
  const tap: LngLat = [0, 0];
  const snapped = snapPointToPathFeatures(tap, [
    {
      properties: { class: 'path', type: 'footway' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.03, 0],
          [0.031, 0.001],
        ],
      },
    },
  ]);
  assert.equal(snapped, null);
});

test('snapPointToPathFeatures uses the nearest MultiLineString part, not the longest', () => {
  const tap: LngLat = [0, 0];
  const snapped = snapPointToPathFeatures(tap, [
    {
      properties: { class: 'path', type: 'footway' },
      geometry: {
        type: 'MultiLineString',
        coordinates: [
          [
            [0.04, 0],
            [0.041, 0],
            [0.042, 0],
            [0.043, 0],
          ],
          [
            [0, 0],
            [0, 0.0004],
          ],
        ],
      },
    },
  ]);
  assert.ok(snapped);
  assert.ok(Math.abs(snapped[0]) < 0.0002);
  assert.ok(Math.abs(snapped[1]) < 0.0005);
});

test('lineFollowsTaps is true when a line spans both taps', () => {
  const line: LngLat[] = [
    [0, 0],
    [0, 0.002],
    [0, 0.004],
  ];
  assert.equal(lineFollowsTaps(line, [0, 0.0005], [0, 0.0035]), true);
  assert.equal(lineFollowsTaps(line, [0.01, 0.0005], [0.01, 0.0035]), false);
});

test('lineFollowsTaps rejects a clipped fragment that does not span the taps', () => {
  const clip: LngLat[] = [
    [0, 0.001],
    [0, 0.0012],
  ];
  assert.equal(lineFollowsTaps(clip, [0, 0], [0, 0.004]), false);
});

test('lineFollowsTaps rejects the long way around a loop', () => {
  const loop: LngLat[] = [
    [0, 0],
    [0, 0.01],
    [0.01, 0.01],
    [0.01, 0],
  ];
  assert.equal(lineFollowsTaps(loop, [0, 0], [0.01, 0]), false);
});

test('routeFollowsTaps rejects a detour that passes near both taps', () => {
  const taps: LngLat[] = [
    [0, 0],
    [0, 0.001],
  ];
  const detour: LngLat[] = [
    [0, 0],
    [0.02, 0],
    [0.02, 0.001],
    [0, 0.001],
  ];
  assert.equal(routeFollowsTaps(taps, detour), false);
  assert.equal(routeFollowsTaps(taps, taps), true);
});

test('snapPointToPathFeatures prefers the coral overlay over a nearby road', () => {
  const tap: LngLat = [0, 0];
  const snapped = snapPointToPathFeatures(tap, [
    {
      layer: 'road-street',
      properties: { class: 'street', type: 'residential' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.00012, 0],
          [0.00012, 0.001],
        ],
      },
    },
    {
      layer: 'bt-osm-paths-line',
      properties: { class: 'path', type: 'footway' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0, 0.001],
        ],
      },
    },
  ]);
  assert.ok(snapped);
  assert.ok(Math.abs(snapped[0]) < 0.00005);
});
