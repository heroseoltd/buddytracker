import assert from 'node:assert/strict';
import test from 'node:test';

import { extFromImageMime, normalizeImageMime } from './imageUpload.ts';

test('normalizeImageMime rejects text/plain from Android fetch', () => {
  assert.equal(normalizeImageMime('text/plain', 'file:///tmp/photo.jpg'), 'image/jpeg');
  assert.equal(normalizeImageMime('', 'content://media/123'), 'image/jpeg');
  assert.equal(normalizeImageMime('image/png', null), 'image/png');
  assert.equal(normalizeImageMime('image/jpg', null), 'image/jpeg');
});

test('extFromImageMime', () => {
  assert.equal(extFromImageMime('image/jpeg'), 'jpg');
  assert.equal(extFromImageMime('image/png'), 'png');
});
