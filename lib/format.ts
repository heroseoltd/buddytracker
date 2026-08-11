export function relativeAge(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return 'no fix';
  if (ms < 15_000) return 'just now';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m ago`;
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.round((ms % 3_600_000) / 60_000);
  return mins > 0 ? `${hours}h ${mins}m ago` : `${hours}h ago`;
}

export function clockTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function batteryLabel(level: number | null): string {
  if (level == null) return '—';
  return `${Math.round(level * 100)}%`;
}

export function speedLabel(mps: number | null): string {
  if (mps == null) return '—';
  if (mps < 0.3) return 'stopped';
  return `${(mps * 3.6).toFixed(1)} km/h`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || parts[0] === '') return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
