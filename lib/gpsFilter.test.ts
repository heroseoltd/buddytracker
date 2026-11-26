import assert from 'node:assert/strict';
import test from 'node:test';

import { filterTrailPoints, shouldConnectTrail, shouldKeepGpsFix } from './gpsFilter.ts';

test('first fix is kept', () => {
  assert.equal(
    shouldKeepGpsFix(null, { lat: 38.703, lng: -9.398, recordedAt: 1, accuracy: 12 }),
    true
  );
});

test('rejects a Cascais-scale teleport over the sea', () => {
  const estoril = { lat: 38.703, lng: -9.398, recordedAt: 1_000, accuracy: 18 };
  // ~2.5 km west along the coast / harbour.
  const cascais = { lat: 38.697, lng: -9.422, recordedAt: 4_000, accuracy: 80 };
  assert.equal(shouldKeepGpsFix(estoril, cascais), false);
});

test('keeps a normal walking step', () => {
  const a = { lat: 38.703, lng: -9.398, recordedAt: 1_000, accuracy: 10 };
  const b = { lat: 38.70315, lng: -9.398, recordedAt: 6_000, accuracy: 10 };
  assert.equal(shouldKeepGpsFix(a, b), true);
  assert.equal(shouldConnectTrail(a, b), true);
});

test('does not connect a 400 m gap on the map', () => {
  const a = { lat: 38.703, lng: -9.398, recordedAt: 1_000 };
  const b = { lat: 38.7065, lng: -9.398, recordedAt: 90_000 };
  assert.equal(shouldConnectTrail(a, b), false);
});

test('rejects a very inaccurate hop', () => {
  const a = { lat: 38.703, lng: -9.398, recordedAt: 1_000, accuracy: 12 };
  const b = { lat: 38.704, lng: -9.399, recordedAt: 4_000, accuracy: 120 };
  assert.equal(shouldKeepGpsFix(a, b), false);
});

test('recovers from a poor sea fix onto a sharp land fix', () => {
  const sea = { lat: 38.697, lng: -9.422, recordedAt: 1_000, accuracy: 80 };
  const land = { lat: 38.703, lng: -9.398, recordedAt: 8_000, accuracy: 12 };
  assert.equal(shouldKeepGpsFix(sea, land), true);
});

test('does not treat a sharp Cascais hop as a reacquire', () => {
  const estoril = { lat: 38.703, lng: -9.398, recordedAt: 1_000, accuracy: 12 };
  const cascais = { lat: 38.697, lng: -9.422, recordedAt: 5_000, accuracy: 12 };
  assert.equal(shouldKeepGpsFix(estoril, cascais), false);
});

test('filterTrailPoints drops a sea zigzag and keeps land crumbs', () => {
  const points = [
    { lat: 38.703, lng: -9.398, recordedAt: 1_000, accuracy: 12 },
    { lat: 38.7, lng: -9.41, recordedAt: 2_000, accuracy: 70 },
    { lat: 38.697, lng: -9.422, recordedAt: 3_000, accuracy: 80 },
    { lat: 38.7032, lng: -9.3981, recordedAt: 20_000, accuracy: 10 },
  ];
  const kept = filterTrailPoints(points);
  assert.equal(kept.length, 2);
  assert.equal(kept[0]!.lng, -9.398);
  assert.equal(kept[1]!.lat, 38.7032);
});
