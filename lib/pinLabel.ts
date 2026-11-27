/**
 * What a person's pin says under their avatar, and the colour of the ring
 * round it. One glance should answer "who is that, how far, and are they OK".
 * Pure, so the web and phone maps cannot drift apart.
 */

export type PinPerson = {
  name: string;
  /** Metres from you; null when unknown. */
  distanceM: number | null;
  /** No recent position. */
  isStale: boolean;
  /** Milliseconds since their last position. */
  ageMs: number | null;
  /** A status they set themselves, in words ("Resting"), or null. */
  statusLabel: string | null;
};

export type PinRing = 'ok' | 'attention' | 'stale' | 'sos';

function shortName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  if (!first) return 'Someone';
  return first.length > 12 ? `${first.slice(0, 11)}…` : first;
}

function distance(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

function age(ms: number): string {
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  return `${hours} h ago`;
}

/** "Sam · 320 m", "Jo · resting", "Priya · 12 min ago". */
export function pinLabel(p: PinPerson): string {
  const name = shortName(p.name);
  // How old the position is matters more than anything it says.
  if (p.isStale && p.ageMs != null) return `${name} · ${age(p.ageMs)}`;
  if (p.statusLabel) return `${name} · ${p.statusLabel.toLowerCase()}`;
  if (p.distanceM != null && Number.isFinite(p.distanceM)) return `${name} · ${distance(p.distanceM)}`;
  return name;
}

export function pinRing(p: Pick<PinPerson, 'isStale' | 'statusLabel'>, inSos: boolean): PinRing {
  if (inSos) return 'sos';
  if (p.isStale) return 'stale';
  if (p.statusLabel) return 'attention';
  return 'ok';
}

/** Ring colours: white when fine, so only the people who need a look stand out. */
export const PIN_RING_COLOR: Record<PinRing, string> = {
  ok: '#FFFFFF',
  attention: '#E0A019',
  stale: '#8A9A9C',
  sos: '#D93A3A',
};
