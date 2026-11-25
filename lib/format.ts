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

/** Human-readable message from thrown Errors, Supabase errors, or unknown. */
export function errorMessage(e: unknown, fallback = 'Something went wrong'): string {
  if (typeof e === 'string' && e.trim()) return e.trim();
  if (e instanceof Error && e.message.trim()) return e.message.trim();
  if (e && typeof e === 'object') {
    const msg = (e as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
    const err = (e as { error?: unknown }).error;
    if (typeof err === 'string' && err.trim()) return err.trim();
    const details = (e as { details?: unknown }).details;
    if (typeof details === 'string' && details.trim()) return details.trim();
  }
  return fallback;
}
