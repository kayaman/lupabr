import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSend, putCommandSpy, updateCommandSpy } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  putCommandSpy: vi.fn(),
  updateCommandSpy: vi.fn(),
}));

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: () => ({ send: mockSend }) },
  PutCommand: class {
    constructor(public input: unknown) {
      putCommandSpy(input);
    }
  },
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
  incrementIpRate,
  isLikelyEmail,
  normalizeEmail,
} from '../waitlist';

beforeEach(() => {
  mockSend.mockReset();
  putCommandSpy.mockClear();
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
  it('returns created=true on first insert and writes the canonical row', async () => {
    mockSend.mockResolvedValueOnce({});
    const out = await addToWaitlist({ email: 'Marco@Example.com', name: 'Marco' });
    expect(out).toEqual({ created: true });
    expect(putCommandSpy).toHaveBeenCalledTimes(1);
    const arg = putCommandSpy.mock.calls[0]?.[0] as {
      Item: Record<string, unknown>;
      ConditionExpression: string;
    };
    expect(arg.Item.PK).toBe('WAITLIST');
    expect(arg.Item.SK).toBe('marco@example.com');
    expect(arg.Item.email).toBe('marco@example.com');
    expect(arg.Item.name).toBe('Marco');
    expect(arg.ConditionExpression).toContain('attribute_not_exists');
    expect(typeof arg.Item.expiresAt).toBe('number');
  });

  it('returns created=false on duplicate', async () => {
    const err = new Error('exists');
    err.name = 'ConditionalCheckFailedException';
    mockSend.mockRejectedValueOnce(err);
    const out = await addToWaitlist({ email: 'dup@example.com' });
    expect(out).toEqual({ created: false });
  });

  it('rethrows non-conditional errors', async () => {
    mockSend.mockRejectedValueOnce(new Error('boom'));
    await expect(addToWaitlist({ email: 'x@y.co' })).rejects.toThrow('boom');
  });
});

describe('incrementIpRate', () => {
  it('returns count on success', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: { count: 3 } });
    const out = await incrementIpRate('1.2.3.4', 10);
    expect(out).toEqual({ count: 3 });
    const arg = updateCommandSpy.mock.calls[0]?.[0] as {
      Key: { PK: string; SK: string };
      ExpressionAttributeValues: Record<string, unknown>;
    };
    expect(arg.Key.PK).toBe('WLRATE#1.2.3.4');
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
