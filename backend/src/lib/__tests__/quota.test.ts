import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', () => {
  const cmd = (kind: string) =>
    class {
      kind = kind;
      constructor(public input: unknown) {}
    };
  return {
    DynamoDBDocumentClient: { from: () => ({ send }) },
    GetCommand: cmd('Get'),
    UpdateCommand: cmd('Update'),
  };
});
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));

import {
  QuotaExceededError,
  assertWithinBudget,
  getUsage,
  isQuotaExempt,
  recordUsage,
  usageUnits,
} from '../quota';

const OWNER = '44b83498-10f1-70be-9b91-b7b7f61986c5';
const usedToday = (units: number) => send.mockResolvedValueOnce({ Item: { units } });

beforeEach(() => {
  send.mockReset();
  process.env.QUOTA_EXEMPT_SUBS = ` ${OWNER} , other-sub`;
  process.env.DAILY_UNIT_LIMIT = '300000';
});
afterEach(() => {
  process.env.QUOTA_EXEMPT_SUBS = undefined;
  process.env.DAILY_UNIT_LIMIT = undefined;
});

describe('usage units', () => {
  it('weights output tokens 4x', () => {
    expect(usageUnits({ inputTokens: 58_000, outputTokens: 2_000 })).toBe(66_000);
  });
});

describe('daily budget', () => {
  it('allows a request while under the limit', async () => {
    usedToday(299_999);
    await expect(assertWithinBudget('user')).resolves.toBeUndefined();
  });

  it('refuses once the limit is reached, with time until midnight BRT', async () => {
    usedToday(300_000);
    const err = await assertWithinBudget('user').catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect(err.retryAfterSeconds).toBeGreaterThan(0);
    expect(err.retryAfterSeconds).toBeLessThanOrEqual(24 * 3600);
  });

  it('a user with no usage today starts at 0', async () => {
    send.mockResolvedValueOnce({});
    expect((await getUsage('user')).used).toBe(0);
  });

  it('records weighted units atomically and returns the new total', async () => {
    send.mockResolvedValueOnce({ Attributes: { units: 66_000 } });
    const snap = await recordUsage('user', { inputTokens: 58_000, outputTokens: 2_000 });
    expect(snap).toMatchObject({ used: 66_000, limit: 300_000 });
    const input = send.mock.calls[0]?.[0].input;
    expect(input.UpdateExpression).toMatch(/^ADD units :u/);
    expect(input.ExpressionAttributeValues[':u']).toBe(66_000);
  });
});

describe('exempt users (owner)', () => {
  it('matches exempt subs exactly (trimmed), nothing else', () => {
    expect(isQuotaExempt(OWNER)).toBe(true);
    expect(isQuotaExempt('other-sub')).toBe(true);
    expect(isQuotaExempt('44b83498')).toBe(false);
    expect(isQuotaExempt('')).toBe(false);
  });

  it('are never refused and are not even looked up', async () => {
    await assertWithinBudget(OWNER);
    expect(send).not.toHaveBeenCalled();
  });

  it('still have usage recorded, with no limit reported', async () => {
    send.mockResolvedValueOnce({ Attributes: { units: 10 } });
    expect((await recordUsage(OWNER, { inputTokens: 10, outputTokens: 0 })).limit).toBeNull();
  });
});
