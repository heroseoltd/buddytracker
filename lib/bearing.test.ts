import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  bearingDeg,
  compassPoint,
  destinationPoint,
  distanceM,
  formatDistance,
  polylineEndBearingDeg,
  toLocalPlane,
} from './bearing.ts';

// Real fixtures so a wrong constant shows up as a wrong answer about a real place.
const SCAFELL_PIKE = { lat: 54.4542, lng: -3.2119 };
const GREAT_GABLE = { lat: 54.4821, lng: -3.2196 };
const LANDS_END = { lat: 50.0657, lng: -5.7132 };
const JOHN_O_GROATS = { lat: 58.6373, lng: -3.0689 };

test('distance matches a known short hop', () => {
  // Scafell Pike to Great Gable is about 3.1km as the crow flies.
  const d = distanceM(SCAFELL_PIKE, GREAT_GABLE);
  assert.ok(Math.abs(d - 3110) < 60, `expected ~3110m, got ${Math.round(d)}m`);
});

test('distance matches a known long one', () => {
  // Land's End to John o' Groats, great circle, is about 968km.
  const d = distanceM(LANDS_END, JOHN_O_GROATS);
  assert.ok(Math.abs(d - 968_000) < 5000, `expected ~968km, got ${Math.round(d / 1000)}km`);
});

test('distance is zero to yourself and symmetric', () => {
  assert.equal(distanceM(SCAFELL_PIKE, SCAFELL_PIKE), 0);
  const there = distanceM(SCAFELL_PIKE, GREAT_GABLE);
  const back = distanceM(GREAT_GABLE, SCAFELL_PIKE);
  assert.ok(Math.abs(there - back) < 1e-6, 'distance should be symmetric');
});

test('destinationPoint goes east ~100m', () => {
  const origin = { lat: 54.45, lng: -3.21 };
  const east = destinationPoint(origin, 90, 100);
  assert.ok(Math.abs(distanceM(origin, east) - 100) < 1);
  assert.ok(east.lng > origin.lng);
  assert.ok(Math.abs(east.lat - origin.lat) < 0.0002);
});

test('destinationPoint north is look-ahead for heading-up 3D', () => {
  const origin = { lat: 54.45, lng: -3.21 };
  const ahead = destinationPoint(origin, 0, 110);
  assert.ok(ahead.lat > origin.lat);
  assert.ok(Math.abs(ahead.lng - origin.lng) < 0.0003);
  assert.ok(Math.abs(distanceM(origin, ahead) - 110) < 1);
});

test('cardinal bearings come out on the nose', () => {
  const origin = { lat: 54, lng: -3 };
  assert.ok(Math.abs(bearingDeg(origin, { lat: 55, lng: -3 }) - 0) < 0.01, 'due north');
  assert.ok(Math.abs(bearingDeg(origin, { lat: 54, lng: -2 }) - 90) < 0.5, 'due east');
  assert.ok(Math.abs(bearingDeg(origin, { lat: 53, lng: -3 }) - 180) < 0.01, 'due south');
  assert.ok(Math.abs(bearingDeg(origin, { lat: 54, lng: -4 }) - 270) < 0.5, 'due west');
});

test('bearing is always in [0, 360)', () => {
  const origin = { lat: 54.4542, lng: -3.2119 };
  for (let i = 0; i < 360; i += 7) {
    const rad = (i * Math.PI) / 180;
    const target = {
      lat: origin.lat + 0.01 * Math.cos(rad),
      lng: origin.lng + 0.01 * Math.sin(rad),
    };
    const b = bearingDeg(origin, target);
    assert.ok(b >= 0 && b < 360, `bearing out of range: ${b}`);
  }
});

test('Scafell Pike to Great Gable is roughly north-north-west', () => {
  const b = bearingDeg(SCAFELL_PIKE, GREAT_GABLE);
  assert.ok(b > 330 || b < 360, `expected NNW-ish, got ${b.toFixed(1)}°`);
  assert.equal(compassPoint(b), 'N');
});

test('compass points snap to the nearest of 16', () => {
  assert.equal(compassPoint(0), 'N');
  assert.equal(compassPoint(11), 'N');
  assert.equal(compassPoint(12), 'NNE');
  assert.equal(compassPoint(90), 'E');
  assert.equal(compassPoint(180), 'S');
  assert.equal(compassPoint(270), 'W');
  assert.equal(compassPoint(359), 'N');
  assert.equal(compassPoint(360), 'N', 'wraps');
  assert.equal(compassPoint(-90), 'W', 'handles negatives');
});

test('local plane projection agrees with haversine over party distances', () => {
  // A pin is placed by the projection and labelled by the haversine distance.
  // If these two disagree the map contradicts its own readout, so they must use
  // the same Earth model — an ellipsoidal metresPerDegree against a spherical
  // haversine drifts ~0.1%, which is what this catches.
  const legs: [string, typeof SCAFELL_PIKE, typeof SCAFELL_PIKE][] = [
    ['Scafell Pike → Great Gable', SCAFELL_PIKE, GREAT_GABLE],
    ['due north 1km', { lat: 54.4542, lng: -3.2119 }, { lat: 54.4632, lng: -3.2119 }],
    ['due east 2km', { lat: 54.4542, lng: -3.2119 }, { lat: 54.4542, lng: -3.181 }],
    ['5km north-east', { lat: 54.4542, lng: -3.2119 }, { lat: 54.4992, lng: -3.15 }],
  ];

  for (const [name, from, to] of legs) {
    const { east, north } = toLocalPlane(from, to);
    const planar = Math.hypot(east, north);
    const great = distanceM(from, to);
    assert.ok(
      Math.abs(planar - great) < 0.01,
      `${name}: planar ${planar.toFixed(3)} vs great ${great.toFixed(3)}`
    );
  }
});

test('local plane orients east and north correctly', () => {
  const origin = { lat: 54, lng: -3 };
  const northOf = toLocalPlane(origin, { lat: 54.01, lng: -3 });
  const eastOf = toLocalPlane(origin, { lat: 54, lng: -2.99 });

  assert.ok(northOf.north > 1000 && Math.abs(northOf.east) < 1, 'north should be +north');
  assert.ok(eastOf.east > 500 && Math.abs(eastOf.north) < 1, 'east should be +east');
});

test('polylineEndBearingDeg follows the last segment', () => {
  const east = polylineEndBearingDeg([
    [-3, 54],
    [-2.999, 54],
  ]);
  assert.ok(east != null && Math.abs(east - 90) < 8, `east ${east}`);
  const north = polylineEndBearingDeg([
    [-3, 54],
    [-3, 54.001],
  ]);
  assert.ok(north != null && (north < 8 || north > 352), `north ${north}`);
});

test('distances are rounded the way a walker reads them', () => {
  assert.equal(formatDistance(0), '0m');
  assert.equal(formatDistance(7), '7m');
  assert.equal(formatDistance(7.4), '7m');
  assert.equal(formatDistance(64), '60m');
  assert.equal(formatDistance(816), '820m');
  assert.equal(formatDistance(1420), '1.4km');
  assert.equal(formatDistance(12_400), '12km');
  assert.equal(formatDistance(null), '—');
  assert.equal(formatDistance(NaN), '—');
});
