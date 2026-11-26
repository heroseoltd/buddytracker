/**
 * Watches the group for you: who has dropped off the map, wandered away from
 * everyone, left the route or stopped moving, and whether the trip has run
 * past its back-by time. Everything is worked out on this phone from the
 * positions it already has (see lib/groupWatch).
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { useStore } from '@/hooks/useParty';
import { notifyGroup } from '@/lib/groupNotify';
import {
  EMPTY_WATCH_STATE,
  advanceWatchState,
  describeGroupAlert,
  evaluateGroup,
  type GroupAlertKind,
  type MemberFix,
  type WatchState,
} from '@/lib/groupWatch';
import { CHECK_IN_PAUSE_STATUSES } from '@/lib/memberStatus';
import { isOnTrip } from '@/lib/store';
import { formatHm } from '@/lib/tripPlanModel';

export type GroupNotice = {
  key: string;
  /** Null for notices about the whole trip. */
  userId: string | null;
  kind: GroupAlertKind | 'overdue';
  text: string;
};

const TICK_MS = 30_000;

export function useGroupWatch(route?: [number, number][] | null): GroupNotice[] {
  const state = useStore();
  const [now, setNow] = useState(() => Date.now());
  const [watch, setWatch] = useState<WatchState>(EMPTY_WATCH_STATE);
  const onTrip = isOnTrip();

  // Time passing is itself a signal ("has not moved for 15 minutes").
  useEffect(() => {
    if (!onTrip) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [onTrip]);

  const members = useMemo(
    () => state.memberships.filter((m) => m.leftAt == null && m.isSharing),
    [state.memberships]
  );

  const fixes: MemberFix[] = useMemo(() => {
    const out: MemberFix[] = [];
    for (const m of members) {
      const p = state.positions[m.userId];
      if (p) out.push({ userId: m.userId, lat: p.lat, lng: p.lng, updatedAt: p.updatedAt });
    }
    return out;
  }, [members, state.positions]);

  useEffect(() => {
    if (!onTrip) {
      setWatch(EMPTY_WATCH_STATE);
      return;
    }
    setWatch((prev) => advanceWatchState(prev, fixes));
  }, [fixes, onTrip]);

  const notices = useMemo<GroupNotice[]>(() => {
    if (!onTrip) return [];
    const nameOf = (userId: string) =>
      members.find((m) => m.userId === userId)?.displayName ?? 'Someone';
    const out: GroupNotice[] = evaluateGroup({
      fixes,
      now,
      state: watch,
      route: route && route.length >= 2 ? route : null,
      pausedUserIds: members
        .filter((m) => m.status != null && CHECK_IN_PAUSE_STATUSES.includes(m.status))
        .map((m) => m.userId),
    })
      // You know when you have stopped; being told is noise.
      .filter((a) => !(a.userId === state.selfId && (a.kind === 'stopped' || a.kind === 'no_signal')))
      .map((a) => ({
        key: `${a.kind}:${a.userId}`,
        userId: a.userId,
        kind: a.kind,
        text: describeGroupAlert(a, nameOf(a.userId), a.userId === state.selfId),
      }));

    const returnBy = state.party.returnBy;
    if (returnBy != null && now > returnBy) {
      out.unshift({
        key: `overdue:${returnBy}`,
        userId: null,
        kind: 'overdue',
        text: `This trip is past its back-by time (${formatHm(returnBy)}).`,
      });
    }
    return out;
  }, [onTrip, fixes, now, watch, route, members, state.selfId, state.party.returnBy]);

  // One notification per new problem, not one per recalculation.
  const told = useRef<Set<string>>(new Set());
  useEffect(() => {
    const current = new Set(notices.map((n) => n.key));
    for (const n of notices) {
      if (told.current.has(n.key)) continue;
      told.current.add(n.key);
      if (n.userId !== state.selfId) void notifyGroup(n.text);
    }
    // Forget cleared problems so they are announced again if they come back.
    for (const key of [...told.current]) {
      if (!current.has(key)) told.current.delete(key);
    }
  }, [notices, state.selfId]);

  return notices;
}
