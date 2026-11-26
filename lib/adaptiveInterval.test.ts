import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { adaptiveInterval } from './adaptiveInterval.ts';

describe('adaptiveInterval', () => {
  it('shortens when moving fast', () => {
    const a = adaptiveInterval({ speedMps: 2, nearestBuddyM: 50, batteryLevel: 0.8 });
    assert.equal(a.timeIntervalMs, 5_000);
  });

  it('shortens when nearest buddy is far', () => {
    const a = adaptiveInterval({ speedMps: 0.5, nearestBuddyM: 500, batteryLevel: 0.8 });
    assert.equal(a.timeIntervalMs, 5_000);
  });

  it('lengthens when stationary and clustered', () => {
    const a = adaptiveInterval({ speedMps: 0.1, nearestBuddyM: 40, batteryLevel: 0.8 });
    assert.equal(a.timeIntervalMs, 45_000);
  });

  it('backs off further on low battery', () => {
    const a = adaptiveInterval({ speedMps: 2, nearestBuddyM: 500, batteryLevel: 0.1 });
    assert.equal(a.timeIntervalMs, 90_000);
  });

  it('expedition mode uses a slow battery-first profile', () => {
    const a = adaptiveInterval({
      speedMps: 2,
      nearestBuddyM: 500,
      batteryLevel: 0.8,
      expeditionMode: true,
    });
    assert.equal(a.timeIntervalMs, 150_000);
    assert.equal(a.distanceIntervalM, 100);
  });

  it('expedition mode slows further on critical battery', () => {
    const a = adaptiveInterval({
      speedMps: 1.5,
      nearestBuddyM: 800,
      batteryLevel: 0.1,
      expeditionMode: true,
    });
    assert.ok(a.timeIntervalMs >= 240_000);
  });
});
