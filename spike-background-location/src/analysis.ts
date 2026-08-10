import type { FixRow } from './db';

/**
 * A gap longer than this is called out on the dashboard and in the summary.
 *
 * Lives here rather than in config.ts so this module has no React Native
 * imports and stays runnable under plain node — the metric that decides the
 * phase should be verifiable without a device.
 */
export const GAP_THRESHOLD_MS = 5 * 60 * 1000;

export type Gap = {
  startedAt: number;
  endedAt: number;
  durationMs: number;
  /** app_state recorded on the fix that ended the gap. */
  resumedInState: string | null;
  /** True when the fix ending the gap came from a different runtime than the one before it. */
  acrossRestart: boolean;
};

export type Summary = {
  fixCount: number;
  firstFixAt: number | null;
  lastFixAt: number | null;
  spanMs: number;
  runtimeRestarts: number;
  medianIntervalMs: number | null;
  maxGapMs: number;
  longGaps: Gap[];
  maxDeliveryLagMs: number;
  batteryDrainPerHour: number | null;
  batteryInvalidReason: string | null;
  backgroundFixCount: number;
  medianAccuracyM: number | null;
  mockedFixCount: number;
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function analyse(fixes: FixRow[]): Summary {
  const empty: Summary = {
    fixCount: 0,
    firstFixAt: null,
    lastFixAt: null,
    spanMs: 0,
    runtimeRestarts: 0,
    medianIntervalMs: null,
    maxGapMs: 0,
    longGaps: [],
    maxDeliveryLagMs: 0,
    batteryDrainPerHour: null,
    batteryInvalidReason: 'No fixes recorded.',
    backgroundFixCount: 0,
    medianAccuracyM: null,
    mockedFixCount: 0,
  };
  if (fixes.length === 0) return empty;

  const firstFixAt = fixes[0].recorded_at;
  const lastFixAt = fixes[fixes.length - 1].recorded_at;

  const intervals: number[] = [];
  const longGaps: Gap[] = [];
  let maxGapMs = 0;

  for (let i = 1; i < fixes.length; i++) {
    const prev = fixes[i - 1];
    const curr = fixes[i];
    const delta = curr.recorded_at - prev.recorded_at;
    if (delta < 0) continue; // clock moved backwards; ignore rather than corrupt stats
    intervals.push(delta);
    if (delta > maxGapMs) maxGapMs = delta;
    if (delta >= GAP_THRESHOLD_MS) {
      longGaps.push({
        startedAt: prev.recorded_at,
        endedAt: curr.recorded_at,
        durationMs: delta,
        resumedInState: curr.app_state,
        acrossRestart: curr.session_id !== prev.session_id,
      });
    }
  }

  // Delivery lag reveals OS batching: fixes recorded minutes ago all arriving at
  // once. Distinct from a gap — the positions exist, they were just held back.
  const maxDeliveryLagMs = fixes.reduce(
    (max, f) => Math.max(max, Math.max(0, f.received_at - f.recorded_at)),
    0
  );

  const batterySamples = fixes.filter(
    (f): f is FixRow & { battery: number } => typeof f.battery === 'number'
  );
  let batteryDrainPerHour: number | null = null;
  let batteryInvalidReason: string | null = null;

  if (batterySamples.length < 2) {
    batteryInvalidReason = 'Not enough battery samples.';
  } else {
    const first = batterySamples[0];
    const last = batterySamples[batterySamples.length - 1];
    const chargedDuringTest = batterySamples.some((f, i) => {
      if (i === 0) return false;
      // 2% tolerance: reported level jitters slightly without an actual charge.
      return f.battery > batterySamples[i - 1].battery + 0.02;
    });
    const hours = (last.recorded_at - first.recorded_at) / 3_600_000;
    if (chargedDuringTest) {
      batteryInvalidReason = 'Battery level rose during the test — device was charging. Drain figure is meaningless.';
    } else if (hours < 0.5) {
      batteryInvalidReason = 'Test shorter than 30 minutes — drain rate is too noisy to trust.';
    } else {
      batteryDrainPerHour = ((first.battery - last.battery) * 100) / hours;
    }
  }

  const accuracies = fixes
    .map((f) => f.accuracy)
    .filter((a): a is number => typeof a === 'number');

  const sessions = new Set(fixes.map((f) => f.session_id));

  return {
    fixCount: fixes.length,
    firstFixAt,
    lastFixAt,
    spanMs: lastFixAt - firstFixAt,
    runtimeRestarts: Math.max(0, sessions.size - 1),
    medianIntervalMs: median(intervals),
    maxGapMs,
    longGaps,
    maxDeliveryLagMs,
    batteryDrainPerHour,
    batteryInvalidReason,
    backgroundFixCount: fixes.filter((f) => f.app_state && f.app_state !== 'active').length,
    medianAccuracyM: median(accuracies),
    mockedFixCount: fixes.filter((f) => f.mocked === 1).length,
  };
}
