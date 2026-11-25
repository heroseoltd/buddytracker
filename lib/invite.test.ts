import assert from 'node:assert/strict';
import test from 'node:test';

import { extractInviteCode, inviteDeepLink, inviteShareMessage } from './invite.ts';

test('inviteDeepLink uses onboarding join path', () => {
  assert.equal(
    inviteDeepLink('K7QP2M4X'),
    'buddytracker://onboarding/join?code=K7QP2M4X'
  );
});

test('extractInviteCode from typed code and URL', () => {
  assert.equal(extractInviteCode('k7qp2m4x'), 'K7QP2M4X');
  assert.equal(
    extractInviteCode('buddytracker://onboarding/join?code=K7QP2M4X'),
    'K7QP2M4X'
  );
  assert.equal(extractInviteCode('https://example.com/join?code=K7QP2M4X&x=1'), 'K7QP2M4X');
  assert.equal(extractInviteCode('short'), null);
});

test('inviteShareMessage includes code', () => {
  const msg = inviteShareMessage('K7QP2M4X', 'Scafell');
  assert.match(msg, /K7QP2M4X/);
  assert.match(msg, /Scafell/);
  assert.match(msg, /Trailmates/);
  assert.match(msg, /buddytracker:\/\//);
});
