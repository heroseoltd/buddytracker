import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  EMPTY_PLAN,
  addStop,
  closeLoop,
  isLoopClosed,
  moveStop,
  outAndBackPlan,
  planCoordinates,
  planFromTrack,
  removeLastStop,
  removeStop,
  reroutePlan,
  reversePlan,
  stopIndices,
  straightLegMetres,
  straightRouter,
  type LegRouter,
  type LngLat,
  type RoutePlan,
} from './routePlan.ts';

// Roughly 700 m apart on a north-south line.
const A: LngLat = [-3.2, 54.4];
const B: LngLat = [-3.2, 54.406];
const C: LngLat = [-3.21, 54.406];
const D: LngLat = [-3.21, 54.4];

/** Adds a midpoint so a routed leg is distinguishable from a straight one. */
const pathRouter: LegRouter = async (a, b) => ({
  coordinates: [a, [(a[0] + b[0]) / 2 + 0.0001, (a[1] + b[1]) / 2], b],
  routed: true,
});

async function build(stops: LngLat[], router = pathRouter): Promise<RoutePlan> {
  let plan = EMPTY_PLAN;
  for (const s of stops) plan = await addStop(plan, s, router);
  return plan;
}

function assertConsistent(plan: RoutePlan) {
  assert.equal(plan.legs.length, Math.max(0, plan.stops.length - 1));
  plan.legs.forEach((leg, i) => {
    assert.deepEqual(leg.coordinates[0], plan.stops[i]);
    assert.deepEqual(leg.coordinates[leg.coordinates.length - 1], plan.stops[i + 1]);
  });
}

describe('route plan', () => {
  it('the first stop has no leg; each later stop adds one that follows the router', async () => {
    const one = await build([A]);
    assert.deepEqual(one, { stops: [A], legs: [] });
    assert.deepEqual(planCoordinates(one), [A]);

    const plan = await build([A, B, C]);
    assertConsistent(plan);
    assert.equal(plan.legs.length, 2);
    assert.ok(plan.legs.every((l) => l.routed && l.coordinates.length === 3));
    // A, mid, B, mid, C — the shared stop B is not doubled.
    assert.equal(planCoordinates(plan).length, 5);
    assert.deepEqual(stopIndices(plan), [0, 2, 4]);
  });

  it('ignores a second tap on top of the last stop', async () => {
    const plan = await build([A, B]);
    const again = await addStop(plan, [B[0] + 0.00001, B[1]], pathRouter);
    assert.equal(again, plan);
  });

  it('pins a leg to its stops even when the router starts somewhere nearby', async () => {
    const sloppy: LegRouter = async (a, b) => ({
      coordinates: [[a[0] + 0.0002, a[1]], [0, 0], [b[0] - 0.0002, b[1]]],
      routed: true,
    });
    const plan = await build([A, B], sloppy);
    assertConsistent(plan);
    assert.deepEqual(plan.legs[0].coordinates[1], [0, 0]);
  });

  it('falls back to a straight leg when the router throws', async () => {
    const broken: LegRouter = async () => {
      throw new Error('offline');
    };
    const plan = await build([A, B], broken);
    assert.deepEqual(plan.legs[0], { coordinates: [A, B], routed: false });
    assert.ok(straightLegMetres(plan) > 600);
  });

  it('moving a middle stop redraws only the two legs that touch it', async () => {
    const plan = await build([A, B, C, D]);
    const calls: string[] = [];
    const spy: LegRouter = async (a, b) => {
      calls.push(`${a}>${b}`);
      return pathRouter(a, b);
    };
    const moved = await moveStop(plan, 1, [-3.205, 54.407], spy);
    assertConsistent(moved);
    assert.equal(calls.length, 2);
    assert.equal(moved.legs[2], plan.legs[2]);
  });

  it('moving the first or last stop redraws one leg', async () => {
    const plan = await build([A, B, C]);
    let calls = 0;
    const spy: LegRouter = async (a, b) => {
      calls++;
      return pathRouter(a, b);
    };
    assertConsistent(await moveStop(plan, 0, [-3.201, 54.4], spy));
    assertConsistent(await moveStop(plan, 2, [-3.211, 54.406], spy));
    assert.equal(calls, 2);
  });

  it('removing a middle stop bridges its neighbours; ends just drop a leg', async () => {
    const plan = await build([A, B, C, D]);
    const middle = await removeStop(plan, 1, pathRouter);
    assertConsistent(middle);
    assert.deepEqual(middle.stops, [A, C, D]);

    const first = await removeStop(plan, 0, pathRouter);
    assertConsistent(first);
    assert.deepEqual(first.stops, [B, C, D]);
    assert.equal(first.legs[0], plan.legs[1]);

    const last = await removeStop(plan, 3, pathRouter);
    assertConsistent(last);
    assert.deepEqual(last.stops, [A, B, C]);

    assert.equal(await removeStop(await build([A]), 0, pathRouter), EMPTY_PLAN);
  });

  it('undo drops the last stop without routing', async () => {
    const plan = await build([A, B, C]);
    const undone = removeLastStop(plan);
    assertConsistent(undone);
    assert.deepEqual(undone.stops, [A, B]);
    assert.equal(removeLastStop(await build([A])), EMPTY_PLAN);
  });

  it('reverse flips stops, leg order and each leg', async () => {
    const plan = await build([A, B, C]);
    const rev = reversePlan(plan);
    assertConsistent(rev);
    assert.deepEqual(rev.stops, [C, B, A]);
    assert.deepEqual(planCoordinates(rev), [...planCoordinates(plan)].reverse());
  });

  it('out and back returns the same way and ends at the start', async () => {
    const plan = await build([A, B, C]);
    const oab = outAndBackPlan(plan);
    assertConsistent(oab);
    assert.deepEqual(oab.stops, [A, B, C, B, A]);
    const line = planCoordinates(oab);
    assert.deepEqual(line[0], line[line.length - 1]);
  });

  it('close loop adds a leg back to the start, once', async () => {
    const plan = await build([A, B, C, D]);
    assert.equal(isLoopClosed(plan), false);
    const loop = await closeLoop(plan, pathRouter);
    assertConsistent(loop);
    assert.equal(loop.stops.length, 5);
    assert.equal(isLoopClosed(loop), true);
    assert.equal(await closeLoop(loop, pathRouter), loop);
    // An out-and-back is already closed, so it is left alone.
    assert.equal(outAndBackPlan(loop), loop);
  });

  it('reroute recomputes every leg with the given router', async () => {
    const plan = await build([A, B, C]);
    const straight = await reroutePlan(plan, straightRouter);
    assertConsistent(straight);
    assert.ok(straight.legs.every((l) => !l.routed && l.coordinates.length === 2));
    assert.ok(straightLegMetres(straight) > 1200);
    assert.equal(straightLegMetres(plan), 0);
  });

  it('counts the straight joins of a routed leg whose stop is off the path', async () => {
    const offPath: LegRouter = async (a, b) => ({
      coordinates: [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b],
      routed: true,
      offPathM: 180,
    });
    const plan = await build([A, B, C], offPath);
    assertConsistent(plan);
    assert.equal(straightLegMetres(plan), 360);
    // Survives a reverse and an out-and-back.
    assert.equal(straightLegMetres(reversePlan(plan)), 360);
    assert.equal(straightLegMetres(outAndBackPlan(plan)), 720);
  });

  it('rebuilds a plan from a saved line using its planned stops', () => {
    const line: LngLat[] = [];
    for (let i = 0; i <= 20; i++) line.push([-3.2, 54.4 + i * 0.0005]);
    const plan = planFromTrack(line, [line[0], [-3.2001, 54.405], line[20]]);
    assertConsistent(plan);
    assert.equal(plan.stops.length, 3);
    assert.deepEqual(plan.stops[1], line[10]);
    assert.deepEqual(planCoordinates(plan), line);
  });

  it('spreads stops along an imported line that has none', () => {
    // About 5.5 km: expect a handful of stops, not two and not hundreds.
    const line: LngLat[] = [];
    for (let i = 0; i <= 100; i++) line.push([-3.2, 54.4 + i * 0.0005]);
    const plan = planFromTrack(line);
    assertConsistent(plan);
    assert.ok(plan.stops.length >= 4 && plan.stops.length <= 12, String(plan.stops.length));
    assert.deepEqual(planCoordinates(plan), line);

    assert.deepEqual(planFromTrack([]), EMPTY_PLAN);
    assert.deepEqual(planFromTrack([A]), { stops: [A], legs: [] });
    const two = planFromTrack([A, B]);
    assertConsistent(two);
    assert.equal(two.stops.length, 2);
  });
});
