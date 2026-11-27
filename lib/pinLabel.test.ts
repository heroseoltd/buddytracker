import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pinLabel, pinRing, type PinPerson } from './pinLabel.ts';

const person = (over: Partial<PinPerson> = {}): PinPerson => ({
  name: 'Sam Carter',
  distanceM: 324,
  isStale: false,
  ageMs: 20_000,
  statusLabel: null,
  ...over,
});

describe('pin label', () => {
  it('shows first name and distance', () => {
    assert.equal(pinLabel(person()), 'Sam · 320 m');
    assert.equal(pinLabel(person({ distanceM: 4 })), 'Sam · 10 m');
    assert.equal(pinLabel(person({ distanceM: 1240 })), 'Sam · 1.2 km');
    assert.equal(pinLabel(person({ distanceM: 14_600 })), 'Sam · 15 km');
    assert.equal(pinLabel(person({ distanceM: null })), 'Sam');
  });

  it('a status they set replaces the distance', () => {
    assert.equal(pinLabel(person({ statusLabel: 'Resting' })), 'Sam · resting');
  });

  it('an old position says how old, whatever else is known', () => {
    assert.equal(pinLabel(person({ isStale: true, ageMs: 12 * 60_000, statusLabel: 'Resting' })), 'Sam · 12 min ago');
    assert.equal(pinLabel(person({ isStale: true, ageMs: 135 * 60_000 })), 'Sam · 2 h ago');
  });

  it('copes with long and missing names', () => {
    assert.equal(pinLabel(person({ name: 'Bartholomew-James Smith', distanceM: null })), 'Bartholomew…');
    assert.equal(pinLabel(person({ name: '  ', distanceM: null })), 'Someone');
  });

  it('picks the ring by urgency', () => {
    assert.equal(pinRing(person(), false), 'ok');
    assert.equal(pinRing(person({ statusLabel: 'Resting' }), false), 'attention');
    assert.equal(pinRing(person({ isStale: true, statusLabel: 'Resting' }), false), 'stale');
    assert.equal(pinRing(person({ isStale: true }), true), 'sos');
  });
});
