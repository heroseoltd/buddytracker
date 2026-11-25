import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { packNameForParty, regionBoundsFromPoints } from './offlineMaps.web.ts';

describe('regionBoundsFromPoints', () => {
  it('returns null for an empty list', () => {
    assert.equal(regionBoundsFromPoints([]), null);
  });

  it('pads a single point', () => {
    const b = regionBoundsFromPoints([{ lat: 54.5, lng: -3.0 }]);
    assert.ok(b);
    assert.equal(b.ne[0], -3.0 + 0.04);
    assert.equal(b.ne[1], 54.5 + 0.04);
    assert.equal(b.sw[0], -3.0 - 0.04);
    assert.equal(b.sw[1], 54.5 - 0.04);
  });

  it('spans multiple points with padding', () => {
    const b = regionBoundsFromPoints([
      { lat: 54.0, lng: -3.2 },
      { lat: 54.4, lng: -2.8 },
    ]);
    assert.ok(b);
    assert.equal(b.ne[0], -2.8 + 0.04);
    assert.equal(b.ne[1], 54.4 + 0.04);
    assert.equal(b.sw[0], -3.2 - 0.04);
    assert.equal(b.sw[1], 54.0 - 0.04);
  });
});

describe('packNameForParty', () => {
  it('scopes packs per party', () => {
    assert.equal(packNameForParty('abc'), 'bt-party-abc');
  });
});
