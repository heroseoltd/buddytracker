import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeSync, SYNC_STALE_MS } from './syncHealth.ts';

const NOW = 1_000_000_000;

describe('sync status line', () => {
  it('says nothing alarming off a trip', () => {
    assert.deepEqual(describeSync({ live: false, queued: 4, lastOkAt: null, now: NOW }), {
      text: 'Not on a live trip',
      ok: true,
    });
  });

  it('is only "up to date" when the server was heard from recently and nothing is waiting', () => {
    assert.deepEqual(describeSync({ live: true, queued: 0, lastOkAt: NOW - 3_000, now: NOW }), {
      text: 'Up to date',
      ok: true,
    });
    assert.deepEqual(describeSync({ live: true, queued: 0, lastOkAt: NOW - 45_000, now: NOW }), {
      text: 'Up to date · 45 s ago',
      ok: true,
    });
  });

  it('reports queued updates even with recent contact', () => {
    assert.deepEqual(describeSync({ live: true, queued: 1, lastOkAt: NOW - 3_000, now: NOW }), {
      text: '1 update waiting to send',
      ok: false,
    });
  });

  it('reports lost contact, with what is waiting', () => {
    const at = NOW - SYNC_STALE_MS - 4 * 60_000;
    assert.deepEqual(describeSync({ live: true, queued: 0, lastOkAt: at, now: NOW }), {
      text: 'No contact for 6 min',
      ok: false,
    });
    assert.deepEqual(describeSync({ live: true, queued: 7, lastOkAt: at, now: NOW }), {
      text: 'No contact for 6 min · 7 updates waiting to send',
      ok: false,
    });
  });

  it('never claims to be up to date before the first contact', () => {
    assert.deepEqual(describeSync({ live: true, queued: 0, lastOkAt: null, now: NOW }), {
      text: 'Connecting…',
      ok: false,
    });
  });
});
