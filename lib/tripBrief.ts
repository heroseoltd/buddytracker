/**
 * Parse "HH:MM" or "H:MM" as a local time today (or tomorrow if already past + allowTomorrow).
 */
export function parseTodayHm(input: string, allowTomorrow = true): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(input.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh > 23 || mm > 59) return null;
  const d = new Date();
  d.setSeconds(0, 0);
  d.setHours(hh, mm, 0, 0);
  if (allowTomorrow && d.getTime() < Date.now() - 60_000) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

/** Format ms as local HH:MM for brief inputs. */
export function formatHm(ms: number | null | undefined): string {
  if (ms == null) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatBriefTime(ms: number | null | undefined): string | null {
  if (ms == null) return null;
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
