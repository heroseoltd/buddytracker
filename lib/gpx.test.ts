import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildGpxCourseXml,
  buildGpxXml,
  formatRouteElevation,
  gpxFilename,
  interpolateElevationGaps,
  plannedElevationProfile,
  parseGpx,
  remainingAscentM,
  recordedElevationProfile,
  routeDistanceM,
  routeElevationStats,
  simplifyPolyline,
  trackFromCoordinates,
  unpackTrackCoordinates,
} from './gpx.ts';

test('buildGpxXml round-trips through parseGpx with elevations', () => {
  const xml = buildGpxXml({
    name: 'Scafell day',
    points: [
      { lat: 54.45, lng: -3.21, altitude: 200, recordedAt: 1_700_000_000_000 },
      { lat: 54.46, lng: -3.22, altitude: 250, recordedAt: 1_700_000_060_000 },
      { lat: 54.47, lng: -3.23, altitude: null, recordedAt: 1_700_000_120_000 },
    ],
  });
  assert.match(xml, /<trkpt lat="54\.450000" lon="-3\.210000"/);
  assert.match(xml, /<ele>200\.0<\/ele>/);
  assert.match(xml, /<time>2023-/);
  const parsed = parseGpx(xml);
  assert.ok(parsed);
  assert.equal(parsed!.name, 'Scafell day');
  assert.equal(parsed!.coordinates.length, 3);
  assert.deepEqual(parsed!.coordinates[0], [-3.21, 54.45]);
  assert.ok(parsed!.elevations);
  assert.equal(parsed!.elevations![0], 200);
  assert.equal(parsed!.elevations![1], 250);
  assert.equal(parsed!.elevations![2], null);
});

test('buildGpxCourseXml is a Garmin-style course and does not double on import', () => {
  const xml = buildGpxCourseXml({
    name: 'Helvellyn ridge',
    points: [
      { lat: 54.526, lng: -3.017, altitude: 950 },
      { lat: 54.527, lng: -3.016, altitude: 960 },
      { lat: 54.528, lng: -3.015, altitude: null },
    ],
  });
  assert.match(xml, /<rte>/);
  assert.match(xml, /<type>Course<\/type>/);
  assert.match(xml, /<rtept lat="54\.526000" lon="-3\.017000"/);
  assert.match(xml, /<name>Start<\/name>/);
  assert.match(xml, /<name>Finish<\/name>/);
  assert.match(xml, /<trkpt lat="54\.526000" lon="-3\.017000"/);
  assert.doesNotMatch(xml, /<time>/); // points have no activity timestamps
  const parsed = parseGpx(xml);
  assert.ok(parsed);
  assert.equal(parsed!.coordinates.length, 3);
  assert.equal(parsed!.name, 'Helvellyn ridge');
  assert.equal(parsed!.elevations![0], 950);
  assert.equal(parsed!.elevations![2], null);
});

test('trackFromCoordinates needs two points', () => {
  assert.equal(trackFromCoordinates([[-3.2, 54.4]]), null);
  const track = trackFromCoordinates(
    [
      [-3.21, 54.45],
      [-3.22, 54.46],
    ],
    'Ridge',
    [100, 180]
  );
  assert.ok(track);
  assert.equal(track!.name, 'Ridge');
  assert.equal(track!.coordinates.length, 2);
  assert.deepEqual(track!.elevations, [100, 180]);
});

test('routeDistanceM sums segment lengths', () => {
  const d = routeDistanceM([
    [-3.21, 54.45],
    [-3.22, 54.45],
  ]);
  assert.ok(d > 500);
  assert.ok(d < 900);
});

test('routeElevationStats sums ascent and descent', () => {
  const stats = routeElevationStats([100, 150, 140, 200]);
  assert.ok(stats);
  assert.equal(Math.round(stats!.gainM), 110);
  assert.equal(Math.round(stats!.lossM), 10);
  assert.equal(stats!.minM, 100);
  assert.equal(stats!.maxM, 200);
  assert.equal(formatRouteElevation(stats), '↑ 110 m · ↓ 10 m');
});

test('remainingAscentM from mid-route', () => {
  assert.equal(remainingAscentM([100, 150, 140, 200], 1), 60);
});

test('interpolateElevationGaps fills between known samples', () => {
  assert.deepEqual(interpolateElevationGaps([100, null, null, 130]), [100, 110, 120, 130]);
  assert.deepEqual(interpolateElevationGaps([null, 50, null]), [50, 50, 50]);
});

test('plannedElevationProfile interpolates null elevations', () => {
  const profile = plannedElevationProfile(
    [
      [-3.21, 54.45],
      [-3.22, 54.45],
      [-3.23, 54.45],
    ],
    [100, null, 180]
  );
  assert.equal(profile.length, 3);
  assert.equal(profile[0]!.elevM, 100);
  assert.equal(profile[0]!.distM, 0);
  assert.ok(Math.abs(profile[1]!.elevM - 140) < 0.01);
  assert.equal(profile[2]!.elevM, 180);
  assert.ok(profile[2]!.distM > 1000);
});

test('recordedElevationProfile accumulates walking distance', () => {
  const profile = recordedElevationProfile([
    { lat: 54.45, lng: -3.21, altitude: 200, recordedAt: 1_000 },
    { lat: 54.45, lng: -3.2103, altitude: 210, recordedAt: 8_000 },
  ]);
  assert.equal(profile.length, 2);
  assert.equal(profile[0]!.distM, 0);
  assert.ok(profile[1]!.distM > 15);
  assert.equal(profile[1]!.elevM, 210);
});

test('unpackTrackCoordinates reads optional elevation', () => {
  const unpacked = unpackTrackCoordinates([
    [-3.21, 54.45, 200],
    [-3.22, 54.46],
  ]);
  assert.ok(unpacked);
  assert.equal(unpacked!.coordinates.length, 2);
  assert.deepEqual(unpacked!.elevations, [200, null]);
});

test('gpxFilename sanitises', () => {
  assert.equal(gpxFilename('Hello World!', 1_700_000_000_000), 'hello-world-2023-11-14.gpx');
});

test('simplifyPolyline keeps ends and drops colinear midpoints', () => {
  const dense: [number, number][] = [];
  for (let i = 0; i <= 100; i++) {
    dense.push([-3.0, 54.0 + i * 0.0001]); // straight north
  }
  // bump one point off the line so DP keeps a corner
  dense[50] = [-3.002, 54.005];
  const out = simplifyPolyline(dense, { epsilonM: 5, maxPoints: 20 });
  assert.ok(out.length < dense.length);
  assert.ok(out.length <= 20);
  assert.deepEqual(out[0], dense[0]);
  assert.deepEqual(out[out.length - 1], dense[dense.length - 1]);
  assert.ok(out.length >= 3);
});
