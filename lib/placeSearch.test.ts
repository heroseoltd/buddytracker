import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseLatLng, parseMapboxGeocode, parsePhoton } from './placeSearch.ts';

const feature = (
  name: string,
  key: string,
  value: string,
  lng: number,
  lat: number,
  extra: Record<string, unknown> = {}
) => ({
  geometry: { type: 'Point', coordinates: [lng, lat] },
  properties: { name, osm_key: key, osm_value: value, osm_type: 'N', osm_id: Math.random(), ...extra },
});

describe('place search', () => {
  it('puts the hill above a house or street of the same name', () => {
    const results = parsePhoton({
      features: [
        feature('Catbells', 'building', 'house', -3.1239, 54.5948),
        feature('Helvellyn Street', 'highway', 'residential', -3.1314, 54.6003),
        feature('Helvellyn', 'natural', 'peak', -3.0175, 54.527, { county: 'Westmorland and Furness', state: 'England' }),
      ],
    });
    assert.equal(results[0].name, 'Helvellyn');
    assert.equal(results[0].kind, 'Summit');
    assert.equal(results[0].detail, 'Westmorland and Furness, England');
    // Only one useful result, so the house and the street are still offered, last.
    assert.equal(results.length, 3);
    assert.notEqual(results[results.length - 1].kind, 'Summit');
  });

  it('keeps one entry when a summit is mapped as both peak and viewpoint', () => {
    const results = parsePhoton({
      features: [
        feature('Scafell Pike', 'natural', 'peak', -3.2117, 54.4543),
        feature('Scafell Pike', 'tourism', 'viewpoint', -3.21171, 54.45431),
        feature('Scafell Pike', 'highway', 'residential', -1.2253, 51.6236),
      ],
    });
    assert.equal(results.length, 2);
    assert.equal(results[0].kind, 'Summit');
  });

  it('drops houses and streets once there are enough real places', () => {
    const results = parsePhoton({
      features: [
        feature('Helvellyn', 'building', 'house', -2.9664, 54.4346),
        feature('Helvellyn', 'natural', 'peak', -3.0175, 54.527),
        feature('Helvellyn Gill', 'place', 'locality', -3.05, 54.55),
        feature('Helvellyn Street', 'highway', 'residential', -3.1314, 54.6003),
      ],
    });
    assert.deepEqual(
      results.map((r) => r.kind),
      ['Summit', 'Place']
    );
  });

  it('labels the things walkers search for and picks a sensible zoom', () => {
    const results = parsePhoton({
      features: [
        feature('Ambleside', 'place', 'town', -2.9631, 54.432),
        feature('Old Dungeon Ghyll', 'amenity', 'parking', -3.1022, 54.4453),
        feature('LA22 9BU', 'place', 'postcode', -2.9622, 54.4315),
        feature('Tarn Hows', 'natural', 'water', -3.0319, 54.3917),
      ],
    });
    const byName = Object.fromEntries(results.map((r) => [r.name, r]));
    assert.equal(byName['Ambleside'].kind, 'Town');
    assert.equal(byName['Old Dungeon Ghyll'].kind, 'Car park');
    assert.equal(byName['LA22 9BU'].kind, 'Postcode');
    assert.equal(byName['Tarn Hows'].kind, 'Lake or tarn');
    assert.ok(byName['Ambleside'].zoom < byName['Old Dungeon Ghyll'].zoom);
  });

  it('ignores junk without throwing', () => {
    assert.deepEqual(parsePhoton(null), []);
    assert.deepEqual(parsePhoton({ features: 'no' }), []);
    assert.deepEqual(
      parsePhoton({ features: [{ properties: { name: 'No geometry' } }, feature('', 'place', 'town', 0, 0)] }),
      []
    );
    assert.deepEqual(parseMapboxGeocode({}), []);
  });

  it('accepts coordinates typed straight in', () => {
    const p = parseLatLng('54.4542, -3.2115');
    assert.ok(p);
    assert.equal(p.lat, 54.4542);
    assert.equal(p.lng, -3.2115);
    assert.equal(parseLatLng('Helvellyn'), null);
    assert.equal(parseLatLng('95, 10'), null);
  });

  it('reads the Mapbox fallback format', () => {
    const results = parseMapboxGeocode({
      features: [
        {
          id: 'a',
          geometry: { coordinates: [-2.9623, 54.431] },
          properties: { name: 'Ambleside', place_formatted: 'Cumbria, England', feature_type: 'place' },
        },
      ],
    });
    assert.deepEqual(results[0], {
      id: 'a',
      name: 'Ambleside',
      kind: 'Town or village',
      detail: 'Cumbria, England',
      lat: 54.431,
      lng: -2.9623,
      zoom: 13,
    });
  });
});
