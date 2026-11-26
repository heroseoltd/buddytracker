import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appendClosingStraight,
  doubleBackPlanSketch,
  isPlanLoopClosed,
  reversePlanSketch,
} from './planShape.ts';

const line: [number, number][] = [
  [-3.0, 54.0],
  [-3.0, 54.006],
  [-3.008, 54.006],
];

test('reversePlanSketch flips coordinates, elevations and stops', () => {
  const next = reversePlanSketch({
    coordinates: line,
    elevations: [10, 20, 40],
    controlPoints: [line[0], line[2]],
  });
  assert.deepEqual(next.coordinates, [line[2], line[1], line[0]]);
  assert.deepEqual(next.elevations, [40, 20, 10]);
  assert.deepEqual(next.controlPoints, [line[2], line[0]]);
});

test('doubleBackPlanSketch returns along the same vertices', () => {
  const next = doubleBackPlanSketch({ coordinates: line });
  assert.deepEqual(next.coordinates, [
    line[0],
    line[1],
    line[2],
    line[1],
    line[0],
  ]);
  assert.equal(next.coordinates[0][0], next.coordinates[next.coordinates.length - 1][0]);
  assert.equal(next.coordinates[0][1], next.coordinates[next.coordinates.length - 1][1]);
});

test('doubleBackPlanSketch mirrors elevations and stops', () => {
  const next = doubleBackPlanSketch({
    coordinates: line,
    elevations: [1, 2, 3],
    controlPoints: [line[0], line[1], line[2]],
  });
  assert.deepEqual(next.elevations, [1, 2, 3, 2, 1]);
  assert.deepEqual(next.controlPoints, [line[0], line[1], line[2], line[1], line[0]]);
});

test('isPlanLoopClosed is true when start and finish coincide', () => {
  assert.equal(isPlanLoopClosed(line), false);
  assert.equal(
    isPlanLoopClosed([
      [-3.0, 54.0],
      [-3.0, 54.006],
      [-3.0, 54.0],
    ]),
    true
  );
});

test('appendClosingStraight joins finish to start', () => {
  const next = appendClosingStraight({ coordinates: line, elevations: [1, 2, 3] });
  assert.deepEqual(next.coordinates[next.coordinates.length - 1], line[0]);
  assert.equal(next.coordinates.length, 4);
  assert.deepEqual(next.elevations, [1, 2, 3, 1]);
  const closed = appendClosingStraight(next);
  assert.equal(closed.coordinates.length, 4);
});
