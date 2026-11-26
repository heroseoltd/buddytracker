import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('position queue (unit via reset helper)', () => {
  it('drops oldest beyond MAX_QUEUE_DEPTH', async () => {
    const queue = await import('./queue.ts');
    queue._resetQueueForTests([]);

    const base = {
      partyId: 'p1',
      userId: 'u1',
      lat: 54.45,
      lng: -3.21,
      altitude: 400,
      altitudeSource: 'gps' as const,
      pressureHpa: null,
      accuracy: 10,
      heading: 90,
      speed: 1,
      batteryLevel: 0.8,
    };

    for (let i = 0; i < queue.MAX_QUEUE_DEPTH + 25; i++) {
      await queue.enqueuePing({ ...base, recordedAt: 1_000 + i });
    }

    const depth = await queue.getQueueDepth();
    assert.equal(depth, queue.MAX_QUEUE_DEPTH);

    const all = await queue.peekQueue();
    assert.equal(all[0].recordedAt, 1_000 + 25);
    assert.equal(all[all.length - 1].recordedAt, 1_000 + queue.MAX_QUEUE_DEPTH + 24);
  });

  it('flush sends newest to upsert and full backlog to insert, then clears', async () => {
    const queue = await import('./queue.ts');
    queue._resetQueueForTests([
      {
        id: 'a',
        partyId: 'p1',
        userId: 'u1',
        lat: 1,
        lng: 1,
        altitude: null,
        altitudeSource: null,
        pressureHpa: null,
        accuracy: null,
        heading: null,
        speed: null,
        batteryLevel: null,
        recordedAt: 100,
      },
      {
        id: 'b',
        partyId: 'p1',
        userId: 'u1',
        lat: 2,
        lng: 2,
        altitude: null,
        altitudeSource: null,
        pressureHpa: null,
        accuracy: null,
        heading: null,
        speed: null,
        batteryLevel: null,
        recordedAt: 200,
      },
    ]);

    const result = { upsertedLat: null as number | null, inserted: [] as number[] };

    const n = await queue.flushQueue({
      upsertCurrent: async (ping) => {
        result.upsertedLat = ping.lat;
      },
      insertPings: async (pings) => {
        result.inserted = pings.map((p) => p.recordedAt);
      },
    });

    assert.equal(n, 2);
    assert.deepEqual(result.inserted, [100, 200]);
    assert.equal(result.upsertedLat, 2);
    assert.equal(await queue.getQueueDepth(), 0);
  });
});
