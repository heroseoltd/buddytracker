import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatOsGridRef, osgb36ToGrid, osGridRefFor, wgs84ToOsGrid } from './osGrid.ts';

const dms = (d: number, m: number, s: number) => d + m / 60 + s / 3600;

// Summits and a landmark whose grid references are well known, so a wrong
// constant shows up as a wrong answer about a real place.
const PLACES = [
  { name: 'Scafell Pike', lat: 54.45424, lng: -3.2116, letters: 'NY', e: 321_542, n: 507_219 },
  { name: 'Ben Nevis', lat: 56.79685, lng: -5.00351, letters: 'NN', e: 216_671, n: 771_283 },
  { name: 'Snowdon', lat: 53.06849, lng: -4.07626, letters: 'SH', e: 260_986, n: 354_375 },
  { name: 'Greenwich', lat: 51.47788, lng: -0.00147, letters: 'TQ', e: 538_876, n: 177_322 },
];

test('projection matches the Ordnance Survey worked example to the millimetre', () => {
  // From "A guide to coordinate systems in Great Britain": an OSGB36 position,
  // so this checks the Transverse Mercator step with no datum shift involved.
  const { easting, northing } = osgb36ToGrid(dms(52, 39, 27.2531), dms(1, 43, 4.5177));
  assert.ok(Math.abs(easting - 651_409.903) < 0.002, `easting ${easting}`);
  assert.ok(Math.abs(northing - 313_177.27) < 0.002, `northing ${northing}`);
});

test('datum shift lands the same point from its WGS84 coordinates', () => {
  // The same spot as the worked example, given as WGS84: 52°39′28.72″N 1°42′57.79″E.
  const ref = wgs84ToOsGrid(dms(52, 39, 28.72), dms(1, 42, 57.79));
  assert.ok(ref);
  assert.equal(ref.letters, 'TG');
  assert.ok(Math.abs(ref.easting - 651_409.9) < 5, `easting ${ref.easting}`);
  assert.ok(Math.abs(ref.northing - 313_177.3) < 5, `northing ${ref.northing}`);
});

for (const place of PLACES) {
  test(`${place.name} converts to within 15 m of its known grid reference`, () => {
    const ref = wgs84ToOsGrid(place.lat, place.lng);
    assert.ok(ref, 'should be on the grid');
    assert.equal(ref.letters, place.letters);
    assert.ok(
      Math.abs(ref.easting - place.e) < 15,
      `easting ${ref.easting.toFixed(1)} vs ${place.e}`
    );
    assert.ok(
      Math.abs(ref.northing - place.n) < 15,
      `northing ${ref.northing.toFixed(1)} vs ${place.n}`
    );
  });
}

test('formats 6, 8 and 10 figure references', () => {
  const ref = { easting: 321_542, northing: 507_219, letters: 'NY' };
  assert.equal(formatOsGridRef(ref), 'NY 2154 0721', '8 figures by default');
  assert.equal(formatOsGridRef(ref, 6), 'NY 215 072');
  assert.equal(formatOsGridRef(ref, 8), 'NY 2154 0721');
  assert.equal(formatOsGridRef(ref, 10), 'NY 21542 07219');
});

test('formatting truncates to the south-west corner instead of rounding', () => {
  const ref = { easting: 321_599.9, northing: 507_999.9, letters: 'NY' };
  assert.equal(formatOsGridRef(ref, 6), 'NY 215 079');
  assert.equal(formatOsGridRef(ref, 8), 'NY 2159 0799');
  assert.equal(formatOsGridRef(ref, 10), 'NY 21599 07999');
});

test('formatting keeps leading zeros', () => {
  assert.equal(formatOsGridRef({ easting: 400_007, northing: 300_042, letters: 'SK' }, 10), 'SK 00007 00042');
  assert.equal(formatOsGridRef({ easting: 400_007, northing: 300_042, letters: 'SK' }, 6), 'SK 000 000');
});

test('100 km square letters skip I and cover the corners of the grid', () => {
  // South-west corner of the grid is SV; the square holding Shetland is HU.
  assert.equal(wgs84ToOsGrid(49.92, -6.3)?.letters, 'SV', 'Isles of Scilly');
  assert.equal(wgs84ToOsGrid(60.155, -1.145)?.letters, 'HU', 'Lerwick');
  assert.equal(wgs84ToOsGrid(52.6309, 1.2974)?.letters, 'TG', 'Norwich');
  assert.equal(wgs84ToOsGrid(53.4084, -2.9916)?.letters, 'SJ', 'Liverpool');
});

test('osGridRefFor combines conversion and formatting', () => {
  const eight = osGridRefFor(54.45424, -3.2116);
  assert.ok(eight);
  assert.match(eight, /^NY 215\d 072\d$/);

  const six = osGridRefFor(54.45424, -3.2116, 6);
  assert.equal(six, 'NY 215 072');

  const ten = osGridRefFor(54.45424, -3.2116, 10);
  assert.ok(ten);
  assert.match(ten, /^NY 215\d\d 072\d\d$/);
});

test('positions off the National Grid return null', () => {
  assert.equal(wgs84ToOsGrid(48.8566, 2.3522), null, 'Paris');
  assert.equal(wgs84ToOsGrid(45, -30), null, 'mid-Atlantic');
  assert.equal(wgs84ToOsGrid(40.7128, -74.006), null, 'New York');
  assert.equal(wgs84ToOsGrid(-33.87, 151.21), null, 'Sydney');
  assert.equal(osGridRefFor(48.8566, 2.3522), null);
});

test('non-finite input returns null', () => {
  assert.equal(wgs84ToOsGrid(NaN, -3), null);
  assert.equal(wgs84ToOsGrid(54, Infinity), null);
  assert.equal(osGridRefFor(NaN, NaN), null);
});
