import assert from 'node:assert/strict';
import { test } from 'node:test';

import { estimateWalkMinutes, formatWalkTime } from './walkTime.ts';

test('10 km on the flat at a steady pace is two hours', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 10_000 }), 120);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, pace: 'steady' }), 120);
});

test('ascent adds a minute per 10 m', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: 600 }), 180);
});

test('descent adds a minute per 30 m', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, descentM: 600 }), 140);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: 600, descentM: 600 }), 200);
});

test('pace changes the flat speed only', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, pace: 'relaxed' }), 150);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, pace: 'brisk' }), 100);
  // The climb costs the same whatever the pace.
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: 600, pace: 'relaxed' }), 210);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: 600, pace: 'brisk' }), 160);
});

test('result is whole minutes', () => {
  // 1 km steady = 12 min, plus 25 m up = 2.5 min → 14.5, rounds to 15.
  assert.equal(estimateWalkMinutes({ distanceM: 1000, ascentM: 25 }), 15);
  assert.equal(estimateWalkMinutes({ distanceM: 100 }), 1);
  assert.ok(Number.isInteger(estimateWalkMinutes({ distanceM: 3333, ascentM: 77, descentM: 41 })));
});

test('no usable distance means no estimate', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 0 }), 0);
  assert.equal(estimateWalkMinutes({ distanceM: -500 }), 0);
  assert.equal(estimateWalkMinutes({ distanceM: NaN }), 0);
  assert.equal(estimateWalkMinutes({ distanceM: Infinity }), 0);
  // Height change without distance is not a walk either.
  assert.equal(estimateWalkMinutes({ distanceM: 0, ascentM: 600 }), 0);
});

test('garbage ascent and descent are ignored', () => {
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: -600 }), 120);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: NaN }), 120);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: null, descentM: null }), 120);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, descentM: -Infinity }), 120);
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, ascentM: Infinity, descentM: 300 }), 130);
});

test('an unknown pace falls back to steady', () => {
  const pace = 'sprint' as unknown as 'steady';
  assert.equal(estimateWalkMinutes({ distanceM: 10_000, pace }), 120);
});

test('formats under an hour to the minute', () => {
  assert.equal(formatWalkTime(45), '45 min');
  assert.equal(formatWalkTime(1), '1 min');
  assert.equal(formatWalkTime(59), '59 min');
  assert.equal(formatWalkTime(44.6), '45 min');
});

test('formats hours, rounding to the nearest 5 minutes', () => {
  assert.equal(formatWalkTime(60), '1 h');
  assert.equal(formatWalkTime(135), '2 h 15 min');
  assert.equal(formatWalkTime(133), '2 h 15 min');
  assert.equal(formatWalkTime(137), '2 h 15 min');
  assert.equal(formatWalkTime(138), '2 h 20 min');
  assert.equal(formatWalkTime(62), '1 h');
  assert.equal(formatWalkTime(118), '2 h', 'rounds up into the next hour');
  assert.equal(formatWalkTime(180), '3 h');
  assert.equal(formatWalkTime(59.6), '1 h');
});

test('nothing to show is a dash', () => {
  assert.equal(formatWalkTime(0), '—');
  assert.equal(formatWalkTime(-10), '—');
  assert.equal(formatWalkTime(NaN), '—');
  assert.equal(formatWalkTime(Infinity), '—');
  assert.equal(formatWalkTime(0.2), '—');
});

test('estimate feeds straight into the formatter', () => {
  const minutes = estimateWalkMinutes({ distanceM: 10_000, ascentM: 600 });
  assert.equal(formatWalkTime(minutes), '3 h');
});
