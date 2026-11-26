import assert from 'node:assert/strict';
import test from 'node:test';

import {
  closestPointOnSegment,
  extractNavWaypoints,
  extractRouteTurns,
  isOnRoute,
  isWrongTurn,
  nearestPointOnTrack,
  nextTurnAhead,
  nextWaypointAhead,
  onRouteThresholdM,
  pointAlongTrack,
  relativeBearingDeg,
  signedBearingDelta,
  cueBanner,
} from './gpxNav.ts';

test('closestPointOnSegment projects onto the middle of a short leg', () => {
  const a = { lat: 54.0, lng: -3.0 };
  const b = { lat: 54.01, lng: -3.0 }; // due north ~1.1km
  const p = { lat: 54.005, lng: -3.002 };
  const c = closestPointOnSegment(p, a, b);
  assert.ok(Math.abs(c.lat - 54.005) < 0.0002);
  assert.ok(Math.abs(c.lng - -3.0) < 0.0002);
});

test('nearestPointOnTrack reports off-course distance', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.01, 54.02],
  ];
  const from = { lat: 54.005, lng: -3.005 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.ok(snap!.offCourseM > 200);
  assert.ok(snap!.offCourseM < 600);
  assert.ok(snap!.bearingToTrailDeg >= 0 && snap!.bearingToTrailDeg < 360);
  assert.equal(snap!.onRoute, false);
});

test('nearestPointOnTrack reports remaining distance along route', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.0, 54.02],
  ];
  // On the first segment, halfway — roughly 555m left on seg + 1112m next ≈ 1.6km
  const from = { lat: 54.005, lng: -3.0 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.ok(snap!.remainingM > 1400);
  assert.ok(snap!.remainingM < 1800);
  assert.equal(snap!.onRoute, true);
  assert.equal(snap!.started, true);
  assert.equal(snap!.targetKind, 'continue');
  // On-route with no nearby turn: arrow aims at the next waypoint, not the finish.
  assert.ok(snap!.targetIndex >= 1);
  assert.equal(snap!.cue.phase, 'continue');
  assert.match(snap!.cue.label, /Head to 1/i);
  assert.equal(snap!.wrongTurn, false);
  assert.equal(snap!.nextWaypoint?.label, '1');
});

test('off the start of a route, arrow points at the start', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.0, 54.02],
  ];
  const from = { lat: 53.99, lng: -3.01 }; // south-west of start, not on the line
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.equal(snap!.started, false);
  assert.equal(snap!.targetKind, 'start');
  assert.equal(snap!.targetIndex, 0);
  assert.ok(Math.abs(snap!.target.lat - 54.0) < 1e-6);
  assert.ok(Math.abs(snap!.target.lng - -3.0) < 1e-6);
});

test('progress hint prefers forward segment on a hairpin', () => {
  // North, then south parallel (out-and-back style).
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.001, 54.01],
    [-3.001, 54.0],
  ];
  const nearReturn = { lat: 54.005, lng: -3.0002 };
  const unlocked = nearestPointOnTrack(nearReturn, track);
  assert.ok(unlocked);
  // With progress locked on the outbound leg, stay there even if return is slightly closer.
  const locked = nearestPointOnTrack(nearReturn, track, { hintSegmentIndex: 0 });
  assert.ok(locked);
  assert.equal(locked!.segmentIndex, 0);
});

test('onRouteThresholdM widens with poor GPS', () => {
  assert.equal(onRouteThresholdM(null), 15);
  assert.ok(onRouteThresholdM(30) >= 40);
  assert.ok(isOnRoute(20, 20));
  assert.equal(isOnRoute(50, 10), false);
});

test('relativeBearingDeg wraps', () => {
  assert.equal(relativeBearingDeg(10, 350), 20);
  assert.equal(relativeBearingDeg(0, 90), 270);
});

test('nextWaypointAhead skips the vertex underfoot', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.0002], // ~22 m
    [-3.0, 54.01],
  ];
  const nearest = { lat: 54.0, lng: -3.0 };
  const next = nextWaypointAhead(track, nearest, 0, 70);
  assert.equal(next.index, 2);
});

test('pointAlongTrack interpolates 70 m along the line, not a vertex', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
  ];
  const nearest = { lat: 54.0, lng: -3.0 };
  const pt = pointAlongTrack(track, nearest, 0, 70);
  const d = Math.abs(pt.target.lat - 54.0) * 111_195;
  assert.ok(d > 60 && d < 80);
  assert.ok(pt.target.lat < 54.01);
});

test('extractRouteTurns finds a left at an L-shaped corner', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01], // ~1.1 km north
    [-3.01, 54.01], // ~650 m west
  ];
  const turns = extractRouteTurns(track);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].kind, 'left');
  assert.equal(turns[0].vertexIndex, 1);
  assert.ok(turns[0].alongTrackM > 1000);
  assert.ok(turns[0].alongTrackM < 1300);
});

test('straight track has no heading-change turns', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.0, 54.02],
  ];
  assert.deepEqual(extractRouteTurns(track), []);
});

test('signedBearingDelta is negative for a left', () => {
  const d = signedBearingDelta(0, 270);
  assert.ok(d < -80 && d > -100);
});

test('cue is In Xm, left when approaching a corner', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.01, 54.01],
  ];
  // ~110 m south of the corner, on the northbound leg.
  const from = { lat: 54.009, lng: -3.0 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.equal(snap!.onRoute, true);
  assert.equal(snap!.started, true);
  assert.ok(snap!.nextTurn);
  assert.equal(snap!.nextTurn!.kind, 'left');
  assert.ok(snap!.nextTurn!.alongTrackM - snap!.alongTrackM < 150);
  assert.ok(snap!.nextTurn!.alongTrackM - snap!.alongTrackM > 50);
  assert.equal(snap!.cue.phase, 'soon');
  assert.match(snap!.cue.label, /left/i);
  assert.equal(snap!.targetKind, 'turn');
  const banner = cueBanner(snap!.cue);
  assert.match(banner.distanceLabel, /In /);
  assert.match(banner.actionLabel, /left/i);
  assert.match(banner.actionLabel, /1/);
  assert.equal(snap!.nextWaypoint?.label, '1');
});

test('walking to the start is not a wrong turn', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.0, 54.02],
  ];
  const from = { lat: 53.99, lng: -3.01 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.equal(snap!.started, false);
  assert.equal(snap!.wrongTurn, false);
  assert.equal(snap!.cue.phase, 'start');
  assert.equal(isWrongTurn(200, false, 10), false);
});

test('50 m off the line after starting is a wrong turn', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.0, 54.02],
  ];
  // ~0.001° lng at 54°N is ~65 m east of a mid-route point.
  const from = { lat: 54.01, lng: -2.999 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.equal(snap!.started, true);
  assert.ok(snap!.offCourseM > 50);
  assert.equal(snap!.wrongTurn, true);
  assert.equal(snap!.cue.phase, 'off_route');
  assert.equal(snap!.targetKind, 'rejoin');
});

test('nextTurnAhead skips a turn already passed', () => {
  const turns = extractRouteTurns([
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.01, 54.01],
    [-3.01, 54.02],
  ]);
  assert.ok(turns.length >= 1);
  const after = nextTurnAhead(turns, turns[0].alongTrackM + 40);
  assert.ok(!after || after.alongTrackM > turns[0].alongTrackM);
});

test('10 m before a corner still names waypoint 1, not the next stop', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.01],
    [-3.01, 54.01],
  ];
  // ~10 m south of the corner (~0.00009°).
  const from = { lat: 54.00991, lng: -3.0 };
  const snap = nearestPointOnTrack(from, track);
  assert.ok(snap);
  assert.equal(snap!.nextWaypoint?.label, '1');
  assert.ok(snap!.nextTurn);
  assert.match(snap!.cue.label, /left/i);
  const banner = cueBanner(snap!.cue);
  assert.match(banner.actionLabel, /1/);
});

function densifyLeg(a: [number, number], b: [number, number], steps: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

test('densified snap still numbers the original taps when controlPoints are set', () => {
  const taps: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.006],
    [-3.008, 54.006],
    [-3.008, 54.0],
  ];
  const dense: [number, number][] = [
    ...densifyLeg(taps[0], taps[1], 12),
    ...densifyLeg(taps[1], taps[2], 12),
    ...densifyLeg(taps[2], taps[3], 12),
    taps[3],
  ];
  assert.ok(dense.length > 16);
  const without = extractNavWaypoints(dense).map((w) => w.label);
  assert.ok(without.length > 5, `auto vias: ${without.join(',')}`);
  const withControls = extractNavWaypoints(dense, taps).map((w) => w.label);
  assert.deepEqual(withControls, ['Start', '1', '2', 'Finish']);
});

function loopTrack(): [number, number][] {
  return [
    [-3.0, 54.0],
    [-3.0, 54.008],
    [-3.012, 54.008],
    [-3.012, 54.0],
    [-3.0, 54.0],
  ];
}

test('loop with coincident start/finish prefers the start, not Finish', () => {
  const track = loopTrack();
  const atJoin = { lat: 54.0, lng: -3.0 };
  const snap = nearestPointOnTrack(atJoin, track, { hintSegmentIndex: 0 });
  assert.ok(snap);
  assert.ok(snap!.segmentIndex <= 1, `snapped to segment ${snap!.segmentIndex}`);
  assert.ok(snap!.remainingM > 2000);
  assert.notEqual(snap!.cue.phase, 'arrive');
  assert.notEqual(snap!.targetKind, 'arrive');
  assert.equal(snap!.nextWaypoint?.label, '1');
  assert.match(snap!.cue.label, /Head to 1/i);
});

test('loop without a hint still prefers start when standing on the join', () => {
  const track = loopTrack();
  const atJoin = { lat: 54.0, lng: -3.0 };
  const snap = nearestPointOnTrack(atJoin, track);
  assert.ok(snap);
  assert.ok(snap!.segmentIndex <= 1);
  assert.ok(snap!.remainingM > 2000);
  assert.notEqual(snap!.cue.phase, 'arrive');
});

test('sketched waypoints navigate Start → 1 → 2 → Finish, not the end', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.006],
    [-3.008, 54.006],
    [-3.008, 54.0],
    [-3.0, 54.0],
  ];
  const wps = extractNavWaypoints(track);
  assert.deepEqual(
    wps.map((w) => w.label),
    ['Start', '1', '2', '3', 'Finish']
  );
  const nearStart = { lat: 54.0003, lng: -3.0 };
  const snap = nearestPointOnTrack(nearStart, track, { hintSegmentIndex: 0 });
  assert.ok(snap);
  assert.equal(snap!.nextWaypoint?.label, '1');
  assert.ok(Math.abs(snap!.target.lat - 54.006) < 1e-6);
  assert.notEqual(snap!.targetKind, 'arrive');
});

test('extractNavWaypoints labels a 6-point sketch Start, 1–4, Finish', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.004],
    [-3.004, 54.004],
    [-3.004, 54.0],
    [-3.002, 54.0],
    [-3.0, 54.0],
  ];
  const labels = extractNavWaypoints(track).map((w) => w.label);
  assert.deepEqual(labels, ['Start', '1', '2', '3', '4', 'Finish']);
});

test('out-and-back stays on the outbound when the return is closer', () => {
  // ~20 m between outbound and return. Mid-way, stand nearer the return.
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.008],
    [-3.0003, 54.008],
    [-3.0003, 54.0],
  ];
  const from = { lat: 54.004, lng: -3.00022 };
  const locked = nearestPointOnTrack(from, track, {
    hintSegmentIndex: 0,
    hintAlongTrackM: 400,
  });
  assert.ok(locked);
  assert.equal(locked!.segmentIndex, 0, `snapped to segment ${locked!.segmentIndex}`);
  assert.equal(locked!.nextWaypoint?.label, '1');
  assert.notEqual(locked!.targetKind, 'arrive');
  assert.ok(locked!.remainingM > 1000);
});

test('out-and-back at the start does not aim at Finish beside Start', () => {
  const track: [number, number][] = [
    [-3.0, 54.0],
    [-3.0, 54.008],
    [-3.0003, 54.008],
    [-3.0003, 54.0],
  ];
  const atStart = { lat: 54.0, lng: -3.0 };
  const snap = nearestPointOnTrack(atStart, track, { hintSegmentIndex: 0, hintAlongTrackM: 0 });
  assert.ok(snap);
  assert.ok(snap!.segmentIndex <= 1);
  assert.equal(snap!.nextWaypoint?.label, '1');
  assert.notEqual(snap!.cue.phase, 'arrive');
});

