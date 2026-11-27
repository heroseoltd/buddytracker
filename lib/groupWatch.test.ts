import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { destinationPoint, distanceM } from './bearing.ts';
import {
  advanceWatchState,
  DEFAULT_WATCH_THRESHOLDS,
  describeGroupAlert,
  EMPTY_WATCH_STATE,
  evaluateGroup,
} from './groupWatch.ts';
import type { MemberFix, WatchState } from './groupWatch.ts';

const MIN = 60_000;
const NOW = 1_700_000_000_000;

// Styhead Tarn, below Scafell Pike — somewhere a real party would be.
const BASE = { lat: 54.4735, lng: -3.2 };

/** A fix `metres` from BASE along `bearing`, `ageMin` minutes old. */
const fix = (userId: string, metres = 0, bearing = 90, ageMin = 0): MemberFix => ({
  userId,
  ...destinationPoint(BASE, bearing, metres),
  updatedAt: NOW - ageMin * MIN,
});

const anchorAt = (f: MemberFix, sinceMinAgo: number) => ({
  lat: f.lat,
  lng: f.lng,
  since: NOW - sinceMinAgo * MIN,
});

describe('defaults', () => {
  it('match the agreed thresholds', () => {
    assert.deepEqual(DEFAULT_WATCH_THRESHOLDS, {
      noSignalMs: 10 * MIN,
      stoppedMs: 15 * MIN,
      moveRadiusM: 40,
      separatedM: 400,
      offRouteM: 150,
      offRouteMaxM: 5000,
    });
    assert.deepEqual(EMPTY_WATCH_STATE, { anchors: {} });
  });
});

describe('advanceWatchState', () => {
  it('anchors a member at their first fix', () => {
    const sam = fix('sam', 0, 90, 3);
    const next = advanceWatchState(EMPTY_WATCH_STATE, [sam]);
    assert.deepEqual(next.anchors, {
      sam: { lat: sam.lat, lng: sam.lng, since: sam.updatedAt },
    });
    assert.deepEqual(EMPTY_WATCH_STATE, { anchors: {} }, 'shared empty state untouched');
  });

  it('returns the same reference when nothing changed', () => {
    const first = advanceWatchState(EMPTY_WATCH_STATE, [fix('sam', 0, 90, 5), fix('alex', 100, 90, 5)]);
    // Both shuffle about within the move radius.
    const second = advanceWatchState(first, [fix('sam', 20, 0, 1), fix('alex', 110, 90, 1)]);
    assert.equal(second, first);

    assert.equal(advanceWatchState(EMPTY_WATCH_STATE, []), EMPTY_WATCH_STATE);
  });

  it('resets the anchor once a member moves beyond the radius', () => {
    const start = fix('sam', 0, 90, 20);
    const first = advanceWatchState(EMPTY_WATCH_STATE, [start]);

    const moved = fix('sam', 60, 90, 2);
    const second = advanceWatchState(first, [moved]);

    assert.notEqual(second, first);
    assert.deepEqual(second.anchors.sam, { lat: moved.lat, lng: moved.lng, since: moved.updatedAt });
  });

  it('keeps the original time while a member stays put', () => {
    const start = fix('sam', 0, 90, 20);
    let state = advanceWatchState(EMPTY_WATCH_STATE, [start]);
    for (const age of [15, 10, 5, 0]) {
      state = advanceWatchState(state, [fix('sam', 25, age * 40, age)]);
    }
    assert.equal(state.anchors.sam.since, start.updatedAt);
  });

  it('honours a custom move radius', () => {
    const first = advanceWatchState(EMPTY_WATCH_STATE, [fix('sam', 0, 90, 5)]);
    const nudge = fix('sam', 20, 90, 1);
    assert.equal(advanceWatchState(first, [nudge]), first);
    assert.equal(advanceWatchState(first, [nudge], { moveRadiusM: 10 }).anchors.sam.since, nudge.updatedAt);
  });

  it('never lets a fix older than the anchor move it', () => {
    const first = advanceWatchState(EMPTY_WATCH_STATE, [fix('sam', 0, 90, 5)]);
    // A delayed fix from before they got here, far away.
    const late = fix('sam', 500, 90, 30);
    assert.equal(advanceWatchState(first, [late]), first);
  });

  it('drops anchors for members who are no longer in the group', () => {
    const first = advanceWatchState(EMPTY_WATCH_STATE, [fix('sam', 0, 90, 5), fix('alex', 100, 90, 5)]);
    const second = advanceWatchState(first, [fix('sam', 0, 90, 1)]);

    assert.notEqual(second, first);
    assert.deepEqual(Object.keys(second.anchors), ['sam']);
    assert.equal(second.anchors.sam, first.anchors.sam, 'unchanged anchor is carried over');
  });

  it('does not mutate the previous state', () => {
    const prev: WatchState = {
      anchors: {
        sam: { lat: BASE.lat, lng: BASE.lng, since: NOW - 20 * MIN },
        alex: { lat: BASE.lat, lng: BASE.lng, since: NOW - 20 * MIN },
      },
    };
    const snapshot = structuredClone(prev);
    Object.freeze(prev);
    Object.freeze(prev.anchors);
    Object.freeze(prev.anchors.sam);

    const next = advanceWatchState(prev, [fix('sam', 300, 90, 0), fix('jo', 0, 90, 0)]);

    assert.deepEqual(prev, snapshot);
    assert.notEqual(next, prev);
    assert.deepEqual(Object.keys(next.anchors).sort(), ['jo', 'sam']);
  });

  it('keeps the anchor when a fix has no usable position', () => {
    const first = advanceWatchState(EMPTY_WATCH_STATE, [fix('sam', 0, 90, 5)]);
    const broken: MemberFix = { userId: 'sam', lat: NaN, lng: NaN, updatedAt: NOW };
    assert.equal(advanceWatchState(first, [broken]), first);
  });
});

describe('evaluateGroup', () => {
  it('reports nothing for a tight, moving group', () => {
    const fixes = [fix('sam', 0), fix('alex', 50), fix('jo', 120)];
    const state = advanceWatchState(EMPTY_WATCH_STATE, fixes);
    assert.deepEqual(evaluateGroup({ fixes, now: NOW, state }), []);
  });

  it('reports no signal with the minutes since the last fix', () => {
    const fixes = [fix('sam', 0, 90, 12.5), fix('alex', 30), fix('jo', 60)];
    const alerts = evaluateGroup({ fixes, now: NOW, state: EMPTY_WATCH_STATE });
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'no_signal', minutes: 12 }]);
  });

  it('only fires no signal once the threshold is exceeded', () => {
    const onTheLine = [fix('sam', 0, 90, 10), fix('alex', 30)];
    assert.deepEqual(evaluateGroup({ fixes: onTheLine, now: NOW, state: EMPTY_WATCH_STATE }), []);

    const custom = evaluateGroup({
      fixes: onTheLine,
      now: NOW,
      state: EMPTY_WATCH_STATE,
      thresholds: { noSignalMs: 5 * MIN },
    });
    assert.deepEqual(custom, [{ userId: 'sam', kind: 'no_signal', minutes: 10 }]);
  });

  it('gives a silent member exactly one alert and excludes them from every other check', () => {
    // Sam is silent, far from everyone, far from the route and long stationary.
    const sam = fix('sam', 2000, 0, 30);
    const alex = fix('alex', 0);
    const jo = fix('jo', 50);
    const route: [number, number][] = [
      [BASE.lng, BASE.lat],
      [destinationPoint(BASE, 90, 1000).lng, destinationPoint(BASE, 90, 1000).lat],
    ];
    const state: WatchState = { anchors: { sam: anchorAt(sam, 60) } };

    const alerts = evaluateGroup({ fixes: [sam, alex, jo], now: NOW, state, route });
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'no_signal', minutes: 30 }]);
  });

  it('does not use a silent member as a reference point', () => {
    // Jo is right beside Sam's last known position, but Sam has gone quiet, so
    // the nearest person Jo can actually be measured against is Alex.
    const sam = fix('sam', 1000, 90, 30);
    const jo = fix('jo', 1010, 90);
    const alex = fix('alex', 0);
    const kim = fix('kim', 20);

    const alerts = evaluateGroup({ fixes: [sam, jo, alex, kim], now: NOW, state: EMPTY_WATCH_STATE });
    assert.deepEqual(
      alerts.map((a) => `${a.userId}:${a.kind}`),
      ['sam:no_signal', 'jo:separated']
    );
    assert.equal(alerts[1].distanceM, Math.round(distanceM(jo, kim)));
  });

  it('flags the member who is far from their nearest neighbour', () => {
    const sam = fix('sam', 650);
    const alex = fix('alex', 0);
    const jo = fix('jo', 0, 90);
    const alerts = evaluateGroup({ fixes: [sam, alex, jo], now: NOW, state: EMPTY_WATCH_STATE });
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'separated', distanceM: 650 }]);
  });

  it('measures separation to the nearest other member, not the furthest', () => {
    // Two pairs a kilometre apart: nobody is alone.
    const fixes = [fix('a', 0), fix('b', 30), fix('c', 1000), fix('d', 1030)];
    assert.deepEqual(evaluateGroup({ fixes, now: NOW, state: EMPTY_WATCH_STATE }), []);
  });

  it('reports a separated pair once, on the member with the older fix', () => {
    const older = fix('alex', 0, 90, 4);
    const newer = fix('sam', 650, 90, 1);

    for (const fixes of [
      [older, newer],
      [newer, older],
    ]) {
      const alerts = evaluateGroup({ fixes, now: NOW, state: EMPTY_WATCH_STATE });
      assert.deepEqual(alerts, [{ userId: 'alex', kind: 'separated', distanceM: 650 }]);
    }
  });

  it('breaks a pair tie on the lexicographically larger userId', () => {
    const alex = fix('alex', 0, 90, 2);
    const sam = fix('sam', 650, 90, 2);

    for (const fixes of [
      [alex, sam],
      [sam, alex],
    ]) {
      const alerts = evaluateGroup({ fixes, now: NOW, state: EMPTY_WATCH_STATE });
      assert.deepEqual(alerts, [{ userId: 'sam', kind: 'separated', distanceM: 650 }]);
    }
  });

  it('applies the pair rule when a third member is silent', () => {
    const quiet = fix('quiet', 10, 90, 45);
    const alex = fix('alex', 0, 90, 4);
    const sam = fix('sam', 650, 90, 1);
    const alerts = evaluateGroup({ fixes: [quiet, alex, sam], now: NOW, state: EMPTY_WATCH_STATE });
    assert.deepEqual(alerts, [
      { userId: 'quiet', kind: 'no_signal', minutes: 45 },
      { userId: 'alex', kind: 'separated', distanceM: 650 },
    ]);
  });

  it('cannot be separated when alone', () => {
    const alerts = evaluateGroup({
      fixes: [fix('sam', 0), fix('alex', 5000, 90, 60)],
      now: NOW,
      state: EMPTY_WATCH_STATE,
    });
    assert.deepEqual(alerts, [{ userId: 'alex', kind: 'no_signal', minutes: 60 }]);
  });

  it('measures off-route distance to the segment, not just its vertices', () => {
    // One 4 km leg due east. Its only vertices are 2 km from the midpoint.
    const end = destinationPoint(BASE, 90, 4000);
    const route: [number, number][] = [
      [BASE.lng, BASE.lat],
      [end.lng, end.lat],
    ];
    const mid = destinationPoint(BASE, 90, 2000);
    const near: MemberFix = { userId: 'near', ...destinationPoint(mid, 0, 60), updatedAt: NOW };
    const far: MemberFix = { userId: 'far', ...destinationPoint(mid, 0, 180), updatedAt: NOW };

    const alerts = evaluateGroup({
      fixes: [near, far],
      now: NOW,
      state: EMPTY_WATCH_STATE,
      route,
    });

    assert.equal(alerts.length, 1, 'only the member beyond 150 m is off route');
    assert.equal(alerts[0].userId, 'far');
    assert.equal(alerts[0].kind, 'off_route');
    assert.ok(
      Math.abs((alerts[0].distanceM ?? 0) - 180) <= 2,
      `expected ~180 m, got ${alerts[0].distanceM}`
    );
  });

  it('measures past the end of the route to its last point', () => {
    const end = destinationPoint(BASE, 90, 1000);
    const route: [number, number][] = [
      [BASE.lng, BASE.lat],
      [end.lng, end.lat],
    ];
    const beyond = fix('sam', 1300);
    const alerts = evaluateGroup({
      fixes: [beyond, fix('alex', 1250)],
      now: NOW,
      state: EMPTY_WATCH_STATE,
      route,
    });
    assert.deepEqual(alerts, [
      { userId: 'sam', kind: 'off_route', distanceM: 300 },
      { userId: 'alex', kind: 'off_route', distanceM: 250 },
    ]);
  });

  it('skips the off-route check without a usable route', () => {
    const fixes = [fix('sam', 300, 0), fix('alex', 320, 0)];
    for (const route of [undefined, null, [], [[BASE.lng, BASE.lat]]] as const) {
      const alerts = evaluateGroup({
        fixes,
        now: NOW,
        state: EMPTY_WATCH_STATE,
        route: route as [number, number][] | null | undefined,
      });
      assert.deepEqual(alerts, []);
    }
  });

  it('reports a member who has not moved, in whole minutes', () => {
    const sam = fix('sam', 0);
    const alex = fix('alex', 30);
    const state: WatchState = {
      anchors: { sam: anchorAt(sam, 20.7), alex: anchorAt(alex, 15) },
    };
    const alerts = evaluateGroup({ fixes: [sam, alex], now: NOW, state });
    // Alex is exactly on the threshold, which does not exceed it.
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'stopped', minutes: 20 }]);
  });

  it('never reports paused members as stopped', () => {
    const sam = fix('sam', 0);
    const alex = fix('alex', 30);
    const state: WatchState = {
      anchors: { sam: anchorAt(sam, 40), alex: anchorAt(alex, 25) },
    };
    const alerts = evaluateGroup({ fixes: [sam, alex], now: NOW, state, pausedUserIds: ['sam'] });
    assert.deepEqual(alerts, [{ userId: 'alex', kind: 'stopped', minutes: 25 }]);
  });

  it('still reports a paused member for everything else', () => {
    const sam = fix('sam', 900);
    const alex = fix('alex', 0);
    const jo = fix('jo', 20);
    const state: WatchState = { anchors: { sam: anchorAt(sam, 40) } };
    const alerts = evaluateGroup({
      fixes: [sam, alex, jo],
      now: NOW,
      state,
      pausedUserIds: ['sam'],
    });
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'separated', distanceM: 880 }]);
  });

  it('does not report stopped for a member with no anchor', () => {
    const fixes = [fix('sam', 0), fix('alex', 30)];
    assert.deepEqual(evaluateGroup({ fixes, now: NOW, state: EMPTY_WATCH_STATE }), []);
  });

  it('lets one member carry several alerts', () => {
    const end = destinationPoint(BASE, 90, 1000);
    const route: [number, number][] = [
      [BASE.lng, BASE.lat],
      [end.lng, end.lat],
    ];
    const sam = fix('sam', 700, 0);
    const alex = fix('alex', 0);
    const jo = fix('jo', 40);
    const state: WatchState = { anchors: { sam: anchorAt(sam, 22) } };

    const alerts = evaluateGroup({ fixes: [sam, alex, jo], now: NOW, state, route });
    assert.deepEqual(alerts, [
      { userId: 'sam', kind: 'separated', distanceM: Math.round(distanceM(sam, alex)) },
      { userId: 'sam', kind: 'off_route', distanceM: 700 },
      { userId: 'sam', kind: 'stopped', minutes: 22 },
    ]);
  });

  it('sorts by kind, then by the larger minutes or distance', () => {
    const end = destinationPoint(BASE, 90, 3000);
    const route: [number, number][] = [
      [BASE.lng, BASE.lat],
      [end.lng, end.lat],
    ];

    const quietShort = fix('quiet-short', 0, 90, 11);
    const quietLong = fix('quiet-long', 0, 90, 50);
    const hub1 = fix('hub1', 1000);
    const hub2 = fix('hub2', 1020);
    const strayNear = { userId: 'stray-near', ...destinationPoint(hub1, 0, 500), updatedAt: NOW };
    const strayFar = { userId: 'stray-far', ...destinationPoint(hub1, 180, 900), updatedAt: NOW };

    const state: WatchState = {
      anchors: {
        hub1: anchorAt(hub1, 16),
        hub2: anchorAt(hub2, 45),
        'quiet-long': anchorAt(quietLong, 90),
      },
    };

    const alerts = evaluateGroup({
      // Deliberately shuffled so the order has to come from the sort.
      fixes: [hub1, strayNear, quietShort, hub2, strayFar, quietLong],
      now: NOW,
      state,
      route,
    });

    assert.deepEqual(
      alerts.map((a) => `${a.kind}:${a.userId}`),
      [
        'no_signal:quiet-long',
        'no_signal:quiet-short',
        'separated:stray-far',
        'separated:stray-near',
        'off_route:stray-far',
        'off_route:stray-near',
        'stopped:hub2',
        'stopped:hub1',
      ]
    );
    assert.deepEqual(
      alerts.map((a) => a.minutes ?? a.distanceM),
      [50, 11, 900, 500, 900, 500, 45, 16]
    );
  });

  it('ignores undefined threshold overrides', () => {
    const fixes = [fix('sam', 650), fix('alex', 0), fix('jo', 10)];
    const alerts = evaluateGroup({
      fixes,
      now: NOW,
      state: EMPTY_WATCH_STATE,
      thresholds: { separatedM: undefined },
    });
    assert.deepEqual(alerts, [{ userId: 'sam', kind: 'separated', distanceM: 640 }]);
  });

  it('does not mutate its input', () => {
    const fixes = [fix('sam', 650, 90, 3), fix('alex', 0, 90, 20)];
    const state: WatchState = { anchors: { sam: anchorAt(fixes[0], 30) } };
    const before = structuredClone({ fixes, state });
    evaluateGroup({ fixes, now: NOW, state });
    assert.deepEqual({ fixes, state }, before);
  });
});

describe('describeGroupAlert', () => {
  it('describes each kind for another member', () => {
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'no_signal', minutes: 12 }, 'Sam'),
      'Sam: no signal for 12 min'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'separated', distanceM: 650 }, 'Sam'),
      'Sam is 650 m from the nearest person'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'off_route', distanceM: 180 }, 'Sam'),
      'Sam is 180 m off the route'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'stopped', minutes: 20 }, 'Sam'),
      'Sam has not moved for 20 min'
    );
  });

  it('speaks to the user about themselves', () => {
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'no_signal', minutes: 12 }, 'Sam', true),
      'Your position has not updated for 12 min'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'separated', distanceM: 650 }, 'Sam', true),
      'You are 650 m from the nearest person'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'off_route', distanceM: 180 }, 'Sam', true),
      'You are 180 m off the route'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'stopped', minutes: 20 }, 'Sam', true),
      'You have not moved for 20 min'
    );
  });

  it('switches to kilometres from 1000 m', () => {
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'separated', distanceM: 999 }, 'Sam'),
      'Sam is 999 m from the nearest person'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'separated', distanceM: 1000 }, 'Sam'),
      'Sam is 1.0 km from the nearest person'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'off_route', distanceM: 1234 }, 'Sam'),
      'Sam is 1.2 km off the route'
    );
    assert.equal(
      describeGroupAlert({ userId: 's', kind: 'off_route', distanceM: 1234 }, 'Sam', true),
      'You are 1.2 km off the route'
    );
  });
});

describe('group watch: a route that is nowhere near', () => {
  it('does not warn about a route many kilometres away', async () => {
    const { evaluateGroup, EMPTY_WATCH_STATE } = await import('./groupWatch.ts');
    const route: [number, number][] = [
      [-3.2, 54.45],
      [-3.19, 54.46],
    ];
    const now = 1_000_000;
    const near = evaluateGroup({
      fixes: [{ userId: 'a', lat: 54.455, lng: -3.19, updatedAt: now }],
      now,
      state: EMPTY_WATCH_STATE,
      route,
    });
    assert.ok(near.some((x) => x.kind === 'off_route'));
    const far = evaluateGroup({
      fixes: [{ userId: 'a', lat: 40.79, lng: 17.59, updatedAt: now }],
      now,
      state: EMPTY_WATCH_STATE,
      route,
    });
    assert.equal(far.some((x) => x.kind === 'off_route'), false);
  });
});
