import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PendingSos, SosSendOutcome, SosSender } from './sosOutbox.ts';

const sos = (id: string, over: Partial<PendingSos> = {}): PendingSos => ({
  id,
  partyId: 'party-1',
  userId: 'user-1',
  type: 'manual',
  lat: 54.45,
  lng: -3.21,
  createdAt: 1_000,
  resolvedAt: null,
  ...over,
});

/** A sender that records what it was asked to do and answers from a script. */
function scriptedSender(script: { insert?: SosSendOutcome[]; resolve?: SosSendOutcome[] }) {
  const calls: string[] = [];
  const inserts = [...(script.insert ?? [])];
  const resolves = [...(script.resolve ?? [])];
  const sender: SosSender = {
    insert: async (p) => {
      calls.push(`insert:${p.id}`);
      return inserts.shift() ?? 'sent';
    },
    resolve: async (p) => {
      calls.push(`resolve:${p.id}`);
      return resolves.shift() ?? 'sent';
    },
  };
  return { sender, calls };
}

describe('sos outbox', () => {
  it('keeps an alarm until the server has it, then removes it', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests();
    await outbox.addPendingSos(sos('a'));

    const offline = scriptedSender({ insert: ['retry'] });
    const first = await outbox.drainPendingSos(offline.sender, 'party-1');
    assert.deepEqual(first, { sent: [], rejected: [], remaining: 1 });

    const online = scriptedSender({ insert: ['sent'] });
    const second = await outbox.drainPendingSos(online.sender, 'party-1');
    assert.deepEqual(second, { sent: ['a'], rejected: [], remaining: 0 });
    assert.deepEqual(await outbox.listPendingSos(), []);
  });

  it('does not queue the same alarm twice', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests();
    await outbox.addPendingSos(sos('a'));
    await outbox.addPendingSos(sos('a'));
    assert.equal((await outbox.listPendingSos()).length, 1);
  });

  it('stops at the first alarm that cannot get through', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('a'), sos('b')]);

    const { sender, calls } = scriptedSender({ insert: ['retry'] });
    const result = await outbox.drainPendingSos(sender, 'party-1');
    assert.deepEqual(calls, ['insert:a']);
    assert.equal(result.remaining, 2);
  });

  it('gives up on an alarm the server will never accept', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('a')]);

    const { sender } = scriptedSender({ insert: ['rejected'] });
    const result = await outbox.drainPendingSos(sender, 'party-1');
    assert.deepEqual(result, { sent: [], rejected: ['a'], remaining: 0 });
  });

  it('a cancelled alarm is never inserted, only resolved', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('a')]);

    assert.equal(await outbox.markPendingSosResolved('a', 2_000), true);
    const { sender, calls } = scriptedSender({});
    const result = await outbox.drainPendingSos(sender, 'party-1');
    assert.deepEqual(calls, ['resolve:a']);
    assert.deepEqual(result.sent, ['a']);
    assert.equal(result.remaining, 0);
  });

  it('cancelling while the insert is in flight follows it with a resolve', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('a')]);

    const calls: string[] = [];
    const sender: SosSender = {
      insert: async (p) => {
        calls.push(`insert:${p.id}`);
        await outbox.markPendingSosResolved(p.id, 2_000);
        return 'sent';
      },
      resolve: async (p) => {
        calls.push(`resolve:${p.id}`);
        return 'sent';
      },
    };
    const result = await outbox.drainPendingSos(sender, 'party-1');
    assert.deepEqual(calls, ['insert:a', 'resolve:a']);
    assert.equal(result.remaining, 0);
  });

  it('reports false when cancelling something already delivered', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests();
    assert.equal(await outbox.markPendingSosResolved('gone', 2_000), false);
  });

  it('drops alarms that belong to a trip you have left', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('old', { partyId: 'party-0' }), sos('a')]);

    const { sender, calls } = scriptedSender({});
    const result = await outbox.drainPendingSos(sender, 'party-1');
    assert.deepEqual(calls, ['insert:a']);
    assert.deepEqual(result, { sent: ['a'], rejected: [], remaining: 0 });
  });

  it('seeing the row on the server confirms delivery, but keeps a pending cancel', async () => {
    const outbox = await import('./sosOutbox.ts');
    outbox._resetSosOutboxForTests([sos('a'), sos('b', { resolvedAt: 2_000 })]);

    await outbox.confirmSosDelivered(['a', 'b']);
    const left = await outbox.listPendingSos();
    assert.deepEqual(
      left.map((p) => p.id),
      ['b']
    );
  });

  it('classifies errors conservatively', async () => {
    const { classifySosError } = await import('./sosOutbox.ts');
    assert.equal(classifySosError(null), 'sent');
    // Duplicate key: an earlier attempt landed and only the response was lost.
    assert.equal(classifySosError({ code: '23505' }), 'sent');
    // Party deleted.
    assert.equal(classifySosError({ code: '23503' }), 'rejected');
    // Offline, expired token, and RLS (which a missing session also looks like).
    assert.equal(classifySosError({ message: 'Network request failed' }), 'retry');
    assert.equal(classifySosError({ code: 'PGRST301' }), 'retry');
    assert.equal(classifySosError({ code: '42501' }), 'retry');
  });

  it('makes distinct, well-formed row ids', async () => {
    const { newSosId } = await import('./sosOutbox.ts');
    const ids = new Set(Array.from({ length: 200 }, () => newSosId()));
    assert.equal(ids.size, 200);
    for (const id of ids) {
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
