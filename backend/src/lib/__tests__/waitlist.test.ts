import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSend, updateCommandSpy } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  updateCommandSpy: vi.fn(),
}));

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: () => ({ send: mockSend }) },
  UpdateCommand: class {
    constructor(public input: unknown) {
      updateCommandSpy(input);
    }
  },
}));
vi.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: class {},
}));

import {
  RateLimitedError,
  addToWaitlist,
  hashIp,
  incrementIpRate,
  isLikelyEmail,
  normalizeEmail,
} from '../waitlist';

beforeEach(() => {
  mockSend.mockReset();
  updateCommandSpy.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('normalizeEmail', () => {
  it('lowercases and trims', () => {
    expect(normalizeEmail('  Marco@Example.COM  ')).toBe('marco@example.com');
  });
});

describe('isLikelyEmail', () => {
  it('accepts well-formed emails', () => {
    expect(isLikelyEmail('a@b.co')).toBe(true);
    expect(isLikelyEmail('marco+tag@example.com')).toBe(true);
  });
  it('rejects malformed', () => {
    expect(isLikelyEmail('')).toBe(false);
    expect(isLikelyEmail('marco@')).toBe(false);
    expect(isLikelyEmail('marco@example')).toBe(false);
    expect(isLikelyEmail('marco example.com')).toBe(false);
  });
  it('rejects strings over 200 chars', () => {
    const long = `${'a'.repeat(196)}@b.co`; // 196 + 1 + 4 = 201
    expect(isLikelyEmail(long)).toBe(false);
  });
});

describe('addToWaitlist', () => {
  it('returns created=true on first insert and upserts the canonical row', async () => {
    // ALL_OLD with no prior item → Attributes is undefined.
    mockSend.mockResolvedValueOnce({});
    const out = await addToWaitlist({ email: 'Marco@Example.com', name: 'Marco' });
    expect(out).toEqual({ created: true });
    expect(updateCommandSpy).toHaveBeenCalledTimes(1);
    const arg = updateCommandSpy.mock.calls[0]?.[0] as {
      Key: { PK: string; SK: string };
      UpdateExpression: string;
      ExpressionAttributeNames: Record<string, string>;
      ExpressionAttributeValues: Record<string, unknown>;
      ReturnValues: string;
    };
    expect(arg.Key).toEqual({ PK: 'WAITLIST', SK: 'marco@example.com' });
    expect(arg.ReturnValues).toBe('ALL_OLD');
    // expiresAt is unconditionally set (TTL refresh on duplicate).
    expect(arg.UpdateExpression).toContain('#expiresAt = :expiresAt');
    // addedAt and email use if_not_exists so duplicates preserve original values.
    expect(arg.UpdateExpression).toContain('#addedAt = if_not_exists(#addedAt, :addedAt)');
    expect(arg.UpdateExpression).toContain('#email = if_not_exists(#email, :email)');
    expect(arg.UpdateExpression).toContain('#name = if_not_exists(#name, :name)');
    expect(arg.ExpressionAttributeValues[':email']).toBe('marco@example.com');
    expect(arg.ExpressionAttributeValues[':name']).toBe('Marco');
    expect(typeof arg.ExpressionAttributeValues[':expiresAt']).toBe('number');
  });

  it('returns created=false on duplicate (prior Attributes returned)', async () => {
    mockSend.mockResolvedValueOnce({
      Attributes: { addedAt: '2026-01-01T00:00:00.000Z', email: 'dup@example.com' },
    });
    const out = await addToWaitlist({ email: 'dup@example.com' });
    expect(out).toEqual({ created: false });
  });

  it('only includes optional fields in the update when they are set', async () => {
    mockSend.mockResolvedValueOnce({});
    await addToWaitlist({ email: 'x@y.co' });
    const arg = updateCommandSpy.mock.calls[0]?.[0] as {
      UpdateExpression: string;
      ExpressionAttributeNames: Record<string, string>;
    };
    expect(arg.UpdateExpression).not.toContain('#name');
    expect(arg.UpdateExpression).not.toContain('#role');
    expect(arg.UpdateExpression).not.toContain('#ip');
    expect(arg.UpdateExpression).not.toContain('#userAgent');
    expect(arg.ExpressionAttributeNames).not.toHaveProperty('#name');
  });

  it('rethrows DDB errors that are not duplicate-related', async () => {
    mockSend.mockRejectedValueOnce(new Error('boom'));
    await expect(addToWaitlist({ email: 'x@y.co' })).rejects.toThrow('boom');
  });
});

describe('incrementIpRate', () => {
  it('returns count on success and uses a hashed IP in the partition key', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: { count: 3 } });
    const out = await incrementIpRate('1.2.3.4', 10);
    expect(out).toEqual({ count: 3 });
    const arg = updateCommandSpy.mock.calls[0]?.[0] as {
      Key: { PK: string; SK: string };
      ExpressionAttributeValues: Record<string, unknown>;
    };
    expect(arg.Key.PK).toBe(`WLRATE#${hashIp('1.2.3.4')}`);
    // Sanity: never the raw IP.
    expect(arg.Key.PK).not.toContain('1.2.3.4');
    expect(arg.Key.PK).toMatch(/^WLRATE#[0-9a-f]{16}$/);
    expect(arg.Key.SK).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(arg.ExpressionAttributeValues[':limit']).toBe(10);
  });

  it('throws RateLimitedError when DDB ConditionalCheckFailed', async () => {
    const err = new Error('limit');
    err.name = 'ConditionalCheckFailedException';
    mockSend.mockRejectedValueOnce(err);
    await expect(incrementIpRate('9.9.9.9', 5)).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe('hashIp', () => {
  it('is deterministic and 16 hex chars', () => {
    expect(hashIp('1.2.3.4')).toBe(hashIp('1.2.3.4'));
    expect(hashIp('1.2.3.4')).toMatch(/^[0-9a-f]{16}$/);
    expect(hashIp('1.2.3.4')).not.toBe(hashIp('5.6.7.8'));
  });
});
