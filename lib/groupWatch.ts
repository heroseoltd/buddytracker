/**
 * Who in the group needs attention.
 *
 * Every phone already holds each member's latest position; this turns that into
 * alerts (gone quiet, drifted away from the others, off the route, not moving).
 * Pure functions only — no timers, no I/O — so the caller decides when to run
 * them and the rules can be tested without a device.
 */

import { distanceM, toLocalPlane } from './bearing.ts';

export type MemberFix = { userId: string; lat: number; lng: number; updatedAt: number };

/** Where each member has been (roughly) standing, and since when. */
export type WatchState = { anchors: Record<string, { lat: number; lng: number; since: number }> };

// Frozen because it is shared: a stray write would leak into every group.
export const EMPTY_WATCH_STATE: WatchState = Object.freeze({ anchors: Object.freeze({}) });

export type WatchThresholds = {
  /** No fix for longer than this means the member has gone quiet. */
  noSignalMs: number;
  /** Staying within `moveRadiusM` of one spot for longer than this is "stopped". */
  stoppedMs: number;
  /** Moving further than this from the anchor resets it. */
  moveRadiusM: number;
  /** Further than this from the nearest other member is "separated". */
  separatedM: number;
  /** Further than this from the shared route is "off route". */
  offRouteM: number;
  /** Beyond this the route is treated as not the one being walked. Default 5 km. */
  offRouteMaxM: number;
};

export const DEFAULT_WATCH_THRESHOLDS: WatchThresholds = {
  noSignalMs: 10 * 60_000,
  stoppedMs: 15 * 60_000,
  // Wide enough to absorb GPS wander under trees or beside a crag, so someone
  // sitting still is not seen as moving.
  moveRadiusM: 40,
  separatedM: 400,
  offRouteM: 150,
  offRouteMaxM: 5000,
};

export type GroupAlertKind = 'no_signal' | 'separated' | 'off_route' | 'stopped';

export type GroupAlert = {
  userId: string;
  kind: GroupAlertKind;
  minutes?: number;
  distanceM?: number;
};

const MINUTE_MS = 60_000;

// Most urgent first: someone you cannot see at all outranks someone you can.
const KIND_ORDER: Record<GroupAlertKind, number> = {
  no_signal: 0,
  separated: 1,
  off_route: 2,
  stopped: 3,
};

/** Defaults overlaid with whichever overrides are real numbers. */
function resolveThresholds(overrides?: Partial<WatchThresholds>): WatchThresholds {
  const resolved = { ...DEFAULT_WATCH_THRESHOLDS };
  if (!overrides) return resolved;
  for (const key of Object.keys(resolved) as (keyof WatchThresholds)[]) {
    const value = overrides[key];
    // An explicit `undefined` must not wipe out a default.
    if (typeof value === 'number' && Number.isFinite(value)) resolved[key] = value;
  }
  return resolved;
}

const hasPosition = (fix: MemberFix) => Number.isFinite(fix.lat) && Number.isFinite(fix.lng);

/**
 * Fold the latest fixes into the anchors.
 *
 * Returns `prev` itself when nothing changed so React state does not churn on
 * every position tick; otherwise a new object. Never mutates `prev`.
 */
export function advanceWatchState(
  prev: WatchState,
  fixes: MemberFix[],
  thresholds?: Partial<WatchThresholds>
): WatchState {
  const { moveRadiusM } = resolveThresholds(thresholds);
  const anchors: WatchState['anchors'] = {};
  let changed = false;

  for (const fix of fixes) {
    // If a member appears twice, the later entry builds on the earlier one.
    const anchor = anchors[fix.userId] ?? prev.anchors[fix.userId];

    if (!hasPosition(fix) || !Number.isFinite(fix.updatedAt)) {
      // Nothing to learn from an unusable fix, but they are still in the group.
      if (anchor) anchors[fix.userId] = anchor;
      continue;
    }

    const moved =
      !anchor ||
      // A late-arriving old fix says nothing about where they are now.
      (fix.updatedAt >= anchor.since && distanceM(anchor, fix) > moveRadiusM);

    if (moved) {
      anchors[fix.userId] = { lat: fix.lat, lng: fix.lng, since: fix.updatedAt };
      changed = true;
    } else {
      anchors[fix.userId] = anchor;
    }
  }

  // Anyone no longer in `fixes` has left the group; their anchor goes with them.
  if (!changed && Object.keys(anchors).length === Object.keys(prev.anchors).length) {
    return prev;
  }
  return { anchors };
}

/** Metres from `point` to the nearest point on an `[lng, lat]` polyline. */
function distanceToRouteM(point: MemberFix, route: [number, number][]): number {
  let best = Infinity;

  // Flat plane centred on the member: routes are short, so the distortion over
  // the few hundred metres that matter is far below the alert threshold.
  let a = toLocalPlane(point, { lat: route[0][1], lng: route[0][0] });
  for (let i = 1; i < route.length; i++) {
    const b = toLocalPlane(point, { lat: route[i][1], lng: route[i][0] });

    const dx = b.east - a.east;
    const dy = b.north - a.north;
    const lengthSq = dx * dx + dy * dy;
    // How far along the segment the closest point is, clamped to its ends.
    const t =
      lengthSq === 0
        ? 0
        : Math.max(0, Math.min(1, -(a.east * dx + a.north * dy) / lengthSq));
    const d = Math.hypot(a.east + t * dx, a.north + t * dy);

    if (d < best) best = d;
    a = b;
  }

  return best;
}

/** A route we can measure against: at least two points, all finite. */
function usableRoute(route?: [number, number][] | null): [number, number][] | null {
  if (!route) return null;
  const points = route.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  return points.length >= 2 ? points : null;
}

/**
 * Alerts for the group as it stands at `now`, most urgent first.
 *
 * A member with no recent fix gets `no_signal` and nothing else, and is not
 * used as a reference point either: a stale position is where they *were*, and
 * measuring against it would produce confident nonsense.
 */
export function evaluateGroup(input: {
  fixes: MemberFix[];
  now: number;
  state: WatchState;
  /** Shared route as [lng, lat][]; off-route is only checked when given (>= 2 points). */
  route?: [number, number][] | null;
  /** Members who set a status like "resting" or "at camp": never reported as stopped. */
  pausedUserIds?: string[];
  thresholds?: Partial<WatchThresholds>;
}): GroupAlert[] {
  const { fixes, now, state } = input;
  const t = resolveThresholds(input.thresholds);
  const paused = new Set(input.pausedUserIds ?? []);
  const route = usableRoute(input.route);

  const alerts: GroupAlert[] = [];
  const fresh: MemberFix[] = [];

  for (const fix of fixes) {
    const age = now - fix.updatedAt;
    if (age > t.noSignalMs) {
      alerts.push({ userId: fix.userId, kind: 'no_signal', minutes: Math.floor(age / MINUTE_MS) });
    } else if (hasPosition(fix)) {
      fresh.push(fix);
    }
  }

  // Separated: distance to the nearest other member we can currently see.
  if (fresh.length === 2) {
    const [a, b] = fresh;
    const d = distanceM(a, b);
    if (d > t.separatedM) {
      // Two people are equally far from each other; one line is enough. Blame
      // the older fix, as that is the position more likely to be out of date.
      const subject =
        a.updatedAt !== b.updatedAt
          ? a.updatedAt < b.updatedAt
            ? a
            : b
          : a.userId > b.userId
            ? a
            : b;
      alerts.push({ userId: subject.userId, kind: 'separated', distanceM: Math.round(d) });
    }
  } else if (fresh.length > 2) {
    for (const member of fresh) {
      let nearest = Infinity;
      for (const other of fresh) {
        if (other === member) continue;
        const d = distanceM(member, other);
        if (d < nearest) nearest = d;
      }
      if (nearest > t.separatedM) {
        alerts.push({ userId: member.userId, kind: 'separated', distanceM: Math.round(nearest) });
      }
    }
  }

  for (const member of fresh) {
    if (route) {
      const d = distanceToRouteM(member, route);
      // Further than this and the route is simply not the one being walked
      // (an old route left on the trip), not something to warn about.
      if (d > t.offRouteM && d <= t.offRouteMaxM) {
        alerts.push({ userId: member.userId, kind: 'off_route', distanceM: Math.round(d) });
      }
    }

    const anchor = state.anchors[member.userId];
    if (anchor && !paused.has(member.userId)) {
      const still = now - anchor.since;
      if (still > t.stoppedMs) {
        alerts.push({
          userId: member.userId,
          kind: 'stopped',
          minutes: Math.floor(still / MINUTE_MS),
        });
      }
    }
  }

  const size = (alert: GroupAlert) => alert.minutes ?? alert.distanceM ?? 0;
  return alerts.sort(
    (x, y) =>
      KIND_ORDER[x.kind] - KIND_ORDER[y.kind] ||
      size(y) - size(x) ||
      // Stable, deterministic order for equal alerts so the list does not jitter.
      (x.userId < y.userId ? -1 : x.userId > y.userId ? 1 : 0)
  );
}

/** `650 m` below a kilometre, `1.2 km` from there up. */
function formatAlertDistance(m: number): string {
  const metres = Math.max(0, Math.round(m));
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${metres} m`;
}

/** One line for the phone, e.g. `Sam is 650 m from the nearest person`. */
export function describeGroupAlert(alert: GroupAlert, name: string, isSelf = false): string {
  const minutes = `${Math.max(0, Math.round(alert.minutes ?? 0))} min`;
  const distance = formatAlertDistance(alert.distanceM ?? 0);

  switch (alert.kind) {
    case 'no_signal':
      // "You: no signal" would be meaningless on your own phone; what you can
      // act on is that your position is not getting out.
      return isSelf
        ? `Your position has not updated for ${minutes}`
        : `${name}: no signal for ${minutes}`;
    case 'separated':
      return `${isSelf ? 'You are' : `${name} is`} ${distance} from the nearest person`;
    case 'off_route':
      return `${isSelf ? 'You are' : `${name} is`} ${distance} off the route`;
    case 'stopped':
      return `${isSelf ? 'You have' : `${name} has`} not moved for ${minutes}`;
  }
}
