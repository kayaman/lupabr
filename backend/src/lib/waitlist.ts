import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * Public waitlist for closed-beta. Stored in the DDB single-table:
 *   PK = "WAITLIST", SK = normalized email
 * Per-IP rate limit counters share the table:
 *   PK = "WLRATE#<ip>", SK = "<YYYY-MM-DD>"
 * Both rows carry an `expiresAt` (epoch seconds) for DDB TTL.
 */

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const WAITLIST_TTL_DAYS = 365;
const RATE_LIMIT_TTL_DAYS = 2;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isLikelyEmail(s: string): boolean {
  return EMAIL_RE.test(s) && s.length <= 200;
}

export type WaitlistInput = {
  email: string;
  name?: string;
  role?: string;
  ip?: string;
  userAgent?: string;
};

/**
 * Idempotent insert: returns `created: false` when the email is already on
 * the list, so callers can skip notifications on re-submission.
 */
export async function addToWaitlist(input: WaitlistInput): Promise<{ created: boolean }> {
  const email = normalizeEmail(input.email);
  const expiresAt = Math.floor(Date.now() / 1000) + WAITLIST_TTL_DAYS * 24 * 3600;
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK: 'WAITLIST',
          SK: email,
          email,
          addedAt: new Date().toISOString(),
          expiresAt,
          ...(input.name ? { name: input.name } : {}),
          ...(input.role ? { role: input.role } : {}),
          ...(input.ip ? { ip: input.ip } : {}),
          ...(input.userAgent ? { userAgent: input.userAgent } : {}),
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    return { created: true };
  } catch (e) {
    if (e instanceof Error && e.name === 'ConditionalCheckFailedException') {
      return { created: false };
    }
    throw e;
  }
}

export class RateLimitedError extends Error {
  constructor() {
    super('Waitlist rate limit hit');
    this.name = 'RateLimitedError';
  }
}

const RATE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Atomic counter per (ip, day). Throws RateLimitedError when the count
 * would exceed `limit`. Mirrors the pattern in lib/quota.ts.
 */
export async function incrementIpRate(ip: string, limit: number): Promise<{ count: number }> {
  const date = new Date().toISOString().slice(0, 10);
  if (!RATE_DATE_RE.test(date)) throw new Error(`bad date ${date}`);
  const expiresAt = Math.floor(Date.now() / 1000) + RATE_LIMIT_TTL_DAYS * 24 * 3600;
  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `WLRATE#${ip}`, SK: date },
        UpdateExpression:
          'SET #count = if_not_exists(#count, :zero) + :one, #expiresAt = :expiresAt',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: {
          '#count': 'count',
          '#expiresAt': 'expiresAt',
        },
        ExpressionAttributeValues: {
          ':zero': 0,
          ':one': 1,
          ':limit': limit,
          ':expiresAt': expiresAt,
        },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    const count = Number((res.Attributes as { count?: number } | undefined)?.count ?? 0);
    return { count };
  } catch (e) {
    if (e instanceof Error && e.name === 'ConditionalCheckFailedException') {
      throw new RateLimitedError();
    }
    throw e;
  }
}
