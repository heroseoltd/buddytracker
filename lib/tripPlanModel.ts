/**
 * A trip planned ahead of the day: when, where to meet, which route, when to
 * be back. Lives on this phone until it is started, at which point it becomes
 * a live trip with the same name, brief and route.
 *
 * Pure. Dates are formatted by hand: Android's JS engine does not reliably
 * ship locale data, and a plan that renders as "Invalid Date" is worse than
 * one that is always in the same plain format.
 */

export type TripPlan = {
  id: string;
  name: string;
  /** When the group meets, in local time (ms). Null until a day is chosen. */
  startAt: number | null;
  /** Id of a saved route, or null for a trip without one. */
  routeId: string | null;
  meetPlace: string;
  notes: string;
  /** 'HH:MM' on the trip day (next day if earlier than the start). '' = none. */
  returnByHm: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  createdAt: number;
  updatedAt: number;
};

export type PlanRouteSummary = {
  name: string;
  distanceM: number;
  ascentM: number | null;
  minutes: number;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function newTripPlan(now: number, partial: Partial<TripPlan> = {}): TripPlan {
  return {
    id: `plan-${now}-${Math.floor(Math.random() * 1e6)}`,
    name: '',
    startAt: null,
    routeId: null,
    meetPlace: '',
    notes: '',
    returnByHm: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

/** "9", "9:30", "09.30", "0930", "9 30" → hours and minutes. */
export function parseHm(text: string): { h: number; m: number } | null {
  const t = text.trim();
  if (!t) return null;
  let m = t.match(/^(\d{1,2})[:.\s](\d{2})$/);
  if (!m) m = t.match(/^(\d{2})(\d{2})$/);
  if (!m) {
    const only = t.match(/^(\d{1,2})$/);
    if (!only) return null;
    m = [only[0], only[1], '00'] as unknown as RegExpMatchArray;
  }
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, m: min };
}

export function formatHm(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A clock time on a given day, in local time. */
export function atTimeOnDay(dayMs: number, hm: string): number | null {
  const parsed = parseHm(hm);
  if (!parsed) return null;
  const d = new Date(startOfDay(dayMs));
  d.setHours(parsed.h, parsed.m, 0, 0);
  return d.getTime();
}

export function formatDay(ms: number, now: number): string {
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / DAY_MS);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The next `count` days, for a tap-to-pick date row. */
export function dayOptions(now: number, count = 14): { day: number; label: string }[] {
  const out: { day: number; label: string }[] = [];
  const d = new Date(startOfDay(now));
  for (let i = 0; i < count; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getTime();
    out.push({ day, label: formatDay(day, now) });
  }
  return out;
}

export function formatPlanWhen(startAt: number | null, now: number): string {
  if (startAt == null) return 'No date yet';
  return `${formatDay(startAt, now)}, ${formatHm(startAt)}`;
}

/** When the group expects to be back, as a timestamp. */
export function planReturnBy(plan: TripPlan, now: number): number | null {
  const day = plan.startAt ?? now;
  const at = atTimeOnDay(day, plan.returnByHm);
  if (at == null) return null;
  // "Back by 01:00" on a trip starting at 18:00 means the following morning.
  return plan.startAt != null && at <= plan.startAt ? at + DAY_MS : at;
}

/** Started more than a day ago without being used: shown under "Past". */
export function isPlanPast(plan: TripPlan, now: number): boolean {
  return plan.startAt != null && startOfDay(plan.startAt) < startOfDay(now);
}

/** Upcoming first (soonest at the top), then undated, then past (newest first). */
export function sortTripPlans(plans: TripPlan[], now: number): TripPlan[] {
  const bucket = (p: TripPlan) => (p.startAt == null ? 1 : isPlanPast(p, now) ? 2 : 0);
  return [...plans].sort((a, b) => {
    const ba = bucket(a);
    const bb = bucket(b);
    if (ba !== bb) return ba - bb;
    if (ba === 0) return (a.startAt as number) - (b.startAt as number);
    if (ba === 2) return (b.startAt as number) - (a.startAt as number);
    return b.updatedAt - a.updatedAt;
  });
}

/** The live trip's shared brief, built from a plan when it is started. */
export function planBrief(
  plan: TripPlan,
  now: number
): {
  briefNotes: string | null;
  meetAt: number | null;
  returnBy: number | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
} {
  const lines = [
    plan.meetPlace.trim() ? `Meet: ${plan.meetPlace.trim()}` : '',
    plan.notes.trim(),
  ].filter(Boolean);
  const notes = lines.join('\n').slice(0, 500);
  return {
    briefNotes: notes || null,
    meetAt: plan.startAt,
    returnBy: planReturnBy(plan, now),
    emergencyContactName: plan.emergencyContactName.trim().slice(0, 80) || null,
    emergencyContactPhone: plan.emergencyContactPhone.trim().slice(0, 40) || null,
  };
}

function km(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rounded = Math.round(minutes / 5) * 5;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** What gets sent to the group before the day. */
export function planShareText(
  plan: TripPlan,
  route: PlanRouteSummary | null,
  now: number,
  appName: string
): string {
  const title = plan.name.trim() || 'Walk';
  const lines: string[] = [];
  lines.push(plan.startAt != null ? `${title} — ${formatDay(plan.startAt, now)}` : title);
  if (plan.startAt != null || plan.meetPlace.trim()) {
    const when = plan.startAt != null ? `Meet ${formatHm(plan.startAt)}` : 'Meet';
    lines.push(plan.meetPlace.trim() ? `${when} at ${plan.meetPlace.trim()}` : when);
  }
  if (route) {
    const bits = [km(route.distanceM)];
    if (route.ascentM != null && route.ascentM > 0) bits.push(`${Math.round(route.ascentM)} m of ascent`);
    if (route.minutes > 0) bits.push(`about ${duration(route.minutes)} walking`);
    lines.push(`Route: ${route.name} — ${bits.join(', ')}`);
  }
  const back = planReturnBy(plan, now);
  if (back != null) lines.push(`Back by ${formatHm(back)}`);
  if (plan.notes.trim()) lines.push('', plan.notes.trim());
  lines.push(
    '',
    `We'll use ${appName} to keep track of each other on the hill. Install it beforehand and I'll send the join code when we set off.`
  );
  return lines.join('\n');
}
