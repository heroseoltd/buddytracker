/**
 * Trips planned ahead, kept on this phone (see tripPlanModel for the shape).
 * Same store pattern as savedTrips: load once, keep in memory, notify.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { newTripPlan, sortTripPlans, type TripPlan } from '@/lib/tripPlanModel';

const KEY = 'bt.tripPlans.v1';

type Listener = () => void;

let plans: TripPlan[] = [];
let loaded = false;
let loading: Promise<TripPlan[]> | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const l of listeners) l();
}

async function persist(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(plans));
  } catch (e) {
    console.warn('trip plans save failed', e);
  }
}

function isPlan(raw: unknown): raw is TripPlan {
  const p = raw as Partial<TripPlan> | null;
  return !!p && typeof p.id === 'string' && typeof p.name === 'string';
}

/** Stable reference until the list changes (safe for useSyncExternalStore). */
export function getTripPlans(): TripPlan[] {
  return plans;
}

export function subscribeTripPlans(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadTripPlans(): Promise<TripPlan[]> {
  if (loaded) return plans;
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        const now = Date.now();
        plans = sortTripPlans(
          // Fill any field added since the plan was saved.
          (Array.isArray(parsed) ? parsed : []).filter(isPlan).map((p) => ({ ...newTripPlan(now), ...p })),
          now
        );
      } catch (e) {
        console.warn('trip plans load failed', e);
        plans = [];
      }
      loaded = true;
      emit();
      return plans;
    })();
  }
  return loading;
}

export function getTripPlan(id: string): TripPlan | null {
  return plans.find((p) => p.id === id) ?? null;
}

/** Create or replace a plan. */
export async function saveTripPlan(plan: TripPlan): Promise<TripPlan> {
  await loadTripPlans();
  const now = Date.now();
  const next = { ...plan, updatedAt: now };
  plans = sortTripPlans([next, ...plans.filter((p) => p.id !== plan.id)], now);
  emit();
  await persist();
  return next;
}

export async function removeTripPlan(id: string): Promise<void> {
  await loadTripPlans();
  plans = plans.filter((p) => p.id !== id);
  emit();
  await persist();
}

/** A saved route was deleted: plans that used it keep everything else. */
export async function detachRouteFromPlans(routeId: string): Promise<void> {
  await loadTripPlans();
  if (!plans.some((p) => p.routeId === routeId)) return;
  plans = plans.map((p) => (p.routeId === routeId ? { ...p, routeId: null } : p));
  emit();
  await persist();
}
