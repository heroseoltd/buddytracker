import assert from 'node:assert/strict';
import test from 'node:test';

import { weatherIcon, weatherLabel } from './weather.ts';

test('weatherIcon maps clear / storm', () => {
  assert.equal(weatherIcon(0), 'sunny');
  assert.equal(weatherIcon(3), 'cloudy');
  assert.equal(weatherIcon(61), 'rainy');
  assert.equal(weatherIcon(95), 'thunderstorm');
});

test('weatherLabel covers bands', () => {
  assert.equal(weatherLabel(0), 'Clear');
  assert.equal(weatherLabel(95), 'Storm');
});
