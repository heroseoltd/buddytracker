/**
 * Node test for the pure analysis logic — `node --test --experimental-strip-types`.
 *
 * The dashboard's headline number decides whether the project buys a commercial
 * licence, so it gets checked against known inputs rather than eyeballed on a
 * hillside.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { analyse, GAP_THRESHOLD_MS } from './analysis.ts';
import type { FixRow } from './db.ts';

const T0 = 1_700_000_000_000;

function fix(overrides: Partial<FixRow> & { recorded_at: number }): FixRow {
  return {
    id: overrides.recorded_at,
    session_id: 'a',
    received_at: overrides.recorded_at,
    lat: 54.45,
    lng: -3.21,
    accuracy: 8,
    altitude: 300,
    altitude_accuracy: 3,
    speed: 1.2,
    heading: 90,
    mocked: 0,
    app_state: 'background',
    battery: null,
    low_power: 0,
    ...overrides,
  };
}

/** Fixes every `stepMs`, starting at T0. */
function steady(count: number, stepMs: number, from = T0): FixRow[] {
  return Array.from({ length: count }, (_, i) => fix({ recorded_at: from + i * stepMs }));
}

test('empty log reports no data rather than throwing', () => {
  const s = analyse([]);
  assert.equal(s.fixCount, 0);
  assert.equal(s.maxGapMs, 0);
  assert.equal(s.medianIntervalMs, null);
  assert.deepEqual(s.longGaps, []);
});

test('steady 30s cadence has no long gaps', () => {
  const s = analyse(steady(10, 30_000));
  assert.equal(s.fixCount, 10);
  assert.equal(s.maxGapMs, 30_000);
  assert.equal(s.medianIntervalMs, 30_000);
  assert.equal(s.longGaps.length, 0);
  assert.equal(s.spanMs, 9 * 30_000);
});

test('a suspension is caught as a long gap', () => {
  const before = steady(3, 30_000);
  const gapStart = before[before.length - 1].recorded_at;
  const after = steady(3, 30_000, gapStart + 22 * 60_000);
  const s = analyse([...before, ...after]);

  assert.equal(s.maxGapMs, 22 * 60_000);
  assert.equal(s.longGaps.length, 1);
  assert.equal(s.longGaps[0].durationMs, 22 * 60_000);
  assert.equal(s.longGaps[0].startedAt, gapStart);
  assert.equal(s.longGaps[0].acrossRestart, false);
});

test('gap ending in a new session is flagged as a recovery after a kill', () => {
  const before = steady(2, 30_000);
  const revived = fix({
    recorded_at: T0 + 40 * 60_000,
    session_id: 'b',
    app_state: 'background',
  });
  const s = analyse([...before, revived]);

  assert.equal(s.runtimeRestarts, 1);
  assert.equal(s.longGaps.length, 1);
  assert.equal(s.longGaps[0].acrossRestart, true);
});

test('gap exactly at the threshold counts', () => {
  const s = analyse([fix({ recorded_at: T0 }), fix({ recorded_at: T0 + GAP_THRESHOLD_MS })]);
  assert.equal(s.longGaps.length, 1);
});

test('batched delivery is reported as lag, not as a gap', () => {
  // Fixes recorded 30s apart but all delivered at once, 9 minutes later.
  const deliveredAt = T0 + 10 * 60_000;
  const rows = steady(4, 30_000).map((f) => ({ ...f, received_at: deliveredAt }));
  const s = analyse(rows);

  assert.equal(s.longGaps.length, 0, 'batching must not read as a tracking gap');
  assert.equal(s.maxGapMs, 30_000);
  assert.equal(s.maxDeliveryLagMs, deliveredAt - T0);
});

test('battery drain is computed per hour over the run', () => {
  // 2 hours, 100% -> 88%  => 6%/hr
  const rows = [
    fix({ recorded_at: T0, battery: 1.0 }),
    fix({ recorded_at: T0 + 60 * 60_000, battery: 0.94 }),
    fix({ recorded_at: T0 + 120 * 60_000, battery: 0.88 }),
  ];
  const s = analyse(rows);
  assert.ok(s.batteryDrainPerHour !== null);
  assert.ok(Math.abs(s.batteryDrainPerHour! - 6) < 0.001, `got ${s.batteryDrainPerHour}`);
  assert.equal(s.batteryInvalidReason, null);
});

test('charging mid-test invalidates the battery figure instead of reporting nonsense', () => {
  const rows = [
    fix({ recorded_at: T0, battery: 0.8 }),
    fix({ recorded_at: T0 + 60 * 60_000, battery: 0.5 }),
    fix({ recorded_at: T0 + 120 * 60_000, battery: 0.95 }),
  ];
  const s = analyse(rows);
  assert.equal(s.batteryDrainPerHour, null);
  assert.match(s.batteryInvalidReason ?? '', /charging/i);
});

test('small battery jitter is not mistaken for charging', () => {
  const rows = [
    fix({ recorded_at: T0, battery: 0.9 }),
    fix({ recorded_at: T0 + 30 * 60_000, battery: 0.87 }),
    fix({ recorded_at: T0 + 60 * 60_000, battery: 0.88 }), // +1% jitter
    fix({ recorded_at: T0 + 90 * 60_000, battery: 0.84 }),
  ];
  const s = analyse(rows);
  assert.equal(s.batteryInvalidReason, null);
  assert.ok(s.batteryDrainPerHour !== null);
});

test('short runs refuse to report a drain rate', () => {
  const rows = [
    fix({ recorded_at: T0, battery: 1.0 }),
    fix({ recorded_at: T0 + 10 * 60_000, battery: 0.98 }),
  ];
  const s = analyse(rows);
  assert.equal(s.batteryDrainPerHour, null);
  assert.match(s.batteryInvalidReason ?? '', /30 minutes/);
});

test('foreground-only tracking is visible in the background fix count', () => {
  const rows = [
    fix({ recorded_at: T0, app_state: 'active' }),
    fix({ recorded_at: T0 + 30_000, app_state: 'active' }),
    fix({ recorded_at: T0 + 60_000, app_state: 'background' }),
  ];
  assert.equal(analyse(rows).backgroundFixCount, 1);
});

test('mocked locations are counted so a run can be invalidated', () => {
  const rows = [fix({ recorded_at: T0, mocked: 1 }), fix({ recorded_at: T0 + 30_000, mocked: 0 })];
  assert.equal(analyse(rows).mockedFixCount, 1);
});

test('a backwards clock jump does not corrupt the stats', () => {
  const rows = [
    fix({ recorded_at: T0 }),
    fix({ recorded_at: T0 - 60_000 }), // device clock moved back
    fix({ recorded_at: T0 + 30_000 }),
  ];
  const s = analyse(rows);
  assert.ok(Number.isFinite(s.maxGapMs));
  assert.ok(s.maxGapMs >= 0);
});
