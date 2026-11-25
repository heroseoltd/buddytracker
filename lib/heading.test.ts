import assert from 'node:assert/strict';
import test from 'node:test';

import { fuseHeading, lerpAngleDeg } from './heading.ts';

test('lerpAngleDeg takes the short way around north', () => {
  const mid = lerpAngleDeg(350, 10, 0.5);
  assert.ok(mid < 10 || mid > 350);
});

test('fuseHeading prefers GPS course while walking', () => {
  const h = fuseHeading({
    compassDeg: 10,
    gpsHeadingDeg: 90,
    speedMps: 1.4,
  });
  assert.equal(h, 90);
});

test('fuseHeading uses compass when stationary', () => {
  const h = fuseHeading({
    compassDeg: 10,
    gpsHeadingDeg: 90,
    speedMps: 0.1,
  });
  assert.equal(h, 10);
});

test('fuseHeading uses compass when preferCompass even while walking', () => {
  const h = fuseHeading(
    {
      compassDeg: 10,
      gpsHeadingDeg: 90,
      speedMps: 1.4,
    },
    { preferCompass: true }
  );
  assert.equal(h, 10);
});
