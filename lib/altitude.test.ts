import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  altitudeDelta,
  describeAltitudeDelta,
  formatAltitudeDelta,
  METRES_PER_HPA,
} from './altitude.ts';
import type { Position } from '../types/party.ts';

function pos(overrides: Partial<Position>): Position {
  return {
    partyId: 'p',
    userId: 'u',
    lat: 54.4542,
    lng: -3.2119,
    altitude: null,
    altitudeSource: null,
    pressureHpa: null,
    accuracy: 8,
    heading: 0,
    speed: 1.2,
    batteryLevel: 0.8,
    updatedAt: 0,
    ...overrides,
  };
}

test('pressure difference gives altitude difference with no sea-level reference', () => {
  // 12 hPa lower where they are => they are roughly 100m above.
  const self = pos({ pressureHpa: 990, altitudeSource: 'barometer' });
  const other = pos({ pressureHpa: 978, altitudeSource: 'barometer' });

  const d = altitudeDelta(self, other);
  assert.equal(d.confidence, 'barometric');
  assert.ok(Math.abs(d.deltaM! - 12 * METRES_PER_HPA) < 1e-9);
  assert.ok(d.deltaM! > 99 && d.deltaM! < 101, `got ${d.deltaM}`);
});

test('the sign points the right way', () => {
  // Higher pressure on the other device means they are lower down.
  const self = pos({ pressureHpa: 978 });
  const other = pos({ pressureHpa: 990 });
  assert.ok(altitudeDelta(self, other).deltaM! < 0, 'higher pressure => below you');
});

test('an absolute reference is never needed — only the difference matters', () => {
  // Same 12 hPa gap, wildly different weather. The answer must not move.
  const fair = altitudeDelta(pos({ pressureHpa: 1030 }), pos({ pressureHpa: 1018 }));
  const stormy = altitudeDelta(pos({ pressureHpa: 970 }), pos({ pressureHpa: 958 }));
  assert.ok(Math.abs(fair.deltaM! - stormy.deltaM!) < 1e-9);
});

test('falls back to GPS altitude when either device lacks a barometer', () => {
  const self = pos({ altitude: 300, altitudeSource: 'gps' });
  const other = pos({ altitude: 445, altitudeSource: 'gps' });

  const d = altitudeDelta(self, other);
  assert.equal(d.confidence, 'gps');
  assert.equal(d.deltaM, 145);
});

test('one barometer is not enough — pressure and altitude do not mix', () => {
  const self = pos({ pressureHpa: 990, altitude: 300 });
  const other = pos({ pressureHpa: null, altitude: 445 });

  // Must not subtract a pressure from an altitude; falls through to GPS.
  const d = altitudeDelta(self, other);
  assert.equal(d.confidence, 'gps');
  assert.equal(d.deltaM, 145);
});

test('no usable data reports none rather than guessing', () => {
  assert.deepEqual(altitudeDelta(null, pos({ pressureHpa: 990 })), {
    deltaM: null,
    confidence: 'none',
  });
  assert.deepEqual(altitudeDelta(pos({}), pos({})), { deltaM: null, confidence: 'none' });
});

test('GPS figures are rounded to 10m, barometric to 1m', () => {
  assert.equal(formatAltitudeDelta({ deltaM: 145, confidence: 'gps' }), '+150m');
  assert.equal(formatAltitudeDelta({ deltaM: 145, confidence: 'barometric' }), '+145m');
  assert.equal(formatAltitudeDelta({ deltaM: -32, confidence: 'barometric' }), '−32m');
  assert.equal(formatAltitudeDelta({ deltaM: 0, confidence: 'barometric' }), 'level');
  assert.equal(formatAltitudeDelta({ deltaM: 3, confidence: 'gps' }), 'level', 'rounds into level');
  assert.equal(formatAltitudeDelta({ deltaM: null, confidence: 'none' }), '—');
});

test('prose form reads the way someone would say it', () => {
  assert.equal(describeAltitudeDelta({ deltaM: 45, confidence: 'barometric' }), '45m above you');
  assert.equal(describeAltitudeDelta({ deltaM: -45, confidence: 'barometric' }), '45m below you');
  assert.equal(describeAltitudeDelta({ deltaM: 0, confidence: 'barometric' }), 'Level with you');
  assert.equal(describeAltitudeDelta({ deltaM: null, confidence: 'none' }), 'Altitude unknown');
});
