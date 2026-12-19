import { beforeEach, describe, expect, it, vi } from 'vitest';

// Minimal in-memory DynamoDB that honours the exact conditions
// idempotency.ts relies on, so the state machine is tested end to end.
const { store, send } = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  const conditionFailed = () =>
    Object.assign(new Error('conditional'), { name: 'ConditionalCheckFailedException' });
  const keyOf = (k: { PK: string; SK: string }) => `${k.PK}|${k.SK}`;
  // biome-ignore lint/suspicious/noExplicitAny: test double
  const send = vi.fn(async (cmd: { kind: string; input: any }) => {
    const { input } = cmd;
    switch (cmd.kind) {
      case 'Put': {
        const k = keyOf(input.Item);
        const cur = store.get(k);
        const v = input.ExpressionAttributeValues;
        const reclaimable =
          cur?.userSub === v[':sub'] &&
          (cur?.status === 'FAILED' ||
            (cur?.status === 'PENDING' && (cur.createdAtEpoch as number) < v[':stale']));
        if (cur && !reclaimable) throw conditionFailed();
        store.set(k, { ...input.Item });
        return {};
      }
      case 'Get':
        return { Item: store.get(keyOf(input.Key)) };
      case 'Update': {
        const item = store.get(keyOf(input.Key)) ?? {};
        const v = input.ExpressionAttributeValues;
        if (v[':failed']) {
          if (item.status !== v[':pending']) throw conditionFailed();
          item.status = 'FAILED';
          item.errorCode = v[':code'];
          store.set(keyOf(input.Key), item);
          return {};
        }
        item.status = v[':done'];
        item.result = v[':result'];
        store.set(keyOf(input.Key), item);
        return {};
      }
      case 'Delete': {
        const item = store.get(keyOf(input.Key));
        const v = input.ExpressionAttributeValues;
        if (!item || item.status !== v[':pending'] || item.userSub !== v[':sub']) {
          throw conditionFailed();
        }
        store.delete(keyOf(input.Key));
        return {};
      }
    }
    throw new Error(`unexpected command ${cmd.kind}`);
  });
  return { store, send };
});

vi.mock('@aws-sdk/lib-dynamodb', () => {
  const cmd = (kind: string) =>
    class {
      kind = kind;
      constructor(public input: unknown) {}
    };
  return {
    DynamoDBDocumentClient: { from: () => ({ send }) },
    PutCommand: cmd('Put'),
    GetCommand: cmd('Get'),
    UpdateCommand: cmd('Update'),
    DeleteCommand: cmd('Delete'),
  };
});
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));

import {
  JOB_STALE_SECONDS,
  claimIdempotency,
  completeIdempotency,
  failIdempotency,
  readJob,
  releaseIdempotency,
} from '../idempotency';

const KEY = 'abcdefghijklmnop1234';

beforeEach(() => {
  store.clear();
  send.mockClear();
});

describe('idempotency state machine', () => {
  it('a second claim while the first is pending is in_flight', async () => {
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('fresh');
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('in_flight');
  });

  it('after release, the same key can be claimed again (regression: FAILED lockout)', async () => {
    await claimIdempotency(KEY, 'u1');
    await releaseIdempotency(KEY, 'u1');
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('fresh');
  });

  it('returns the cached result once complete, and release never drops it', async () => {
    await claimIdempotency(KEY, 'u1');
    await completeIdempotency(KEY, { answer: 42 });
    await releaseIdempotency(KEY, 'u1'); // no-op on DONE
    expect(await claimIdempotency(KEY, 'u1')).toEqual({
      status: 'cached',
      result: { answer: 42 },
    });
  });

  it("another user can neither read nor release someone else's key", async () => {
    await claimIdempotency(KEY, 'u1');
    await completeIdempotency(KEY, { secret: true });
    expect((await claimIdempotency(KEY, 'u2')).status).toBe('in_flight');

    store.clear();
    await claimIdempotency(KEY, 'u1');
    await releaseIdempotency(KEY, 'u2');
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('in_flight');
  });
});

describe('async job states', () => {
  it('pending → done is visible to the owner only', async () => {
    await claimIdempotency(KEY, 'u1');
    expect(await readJob(KEY, 'u1')).toEqual({ status: 'pending' });
    await completeIdempotency(KEY, { ok: 1 });
    expect(await readJob(KEY, 'u1')).toEqual({ status: 'done', result: { ok: 1 } });
    expect(await readJob(KEY, 'u2')).toEqual({ status: 'not_found' });
  });

  it('a failed job reports its code and can be claimed again by the owner', async () => {
    await claimIdempotency(KEY, 'u1');
    await failIdempotency(KEY, 'data_unavailable');
    expect(await readJob(KEY, 'u1')).toEqual({ status: 'failed', errorCode: 'data_unavailable' });
    expect((await claimIdempotency(KEY, 'u2')).status).toBe('in_flight');
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('fresh');
  });

  it('a job that died without reporting reads as failed and is reclaimable', async () => {
    await claimIdempotency(KEY, 'u1');
    const row = [...store.values()][0] as { createdAtEpoch: number };
    row.createdAtEpoch -= JOB_STALE_SECONDS + 1;
    expect((await readJob(KEY, 'u1')).status).toBe('failed');
    expect((await claimIdempotency(KEY, 'u1')).status).toBe('fresh');
  });
});
