import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { currentBRDate } from './quota';

/**
 * Public waitlist for closed-beta. Stored in the DDB single-table:
 *   PK = "WAITLIST", SK = normalized email
 * Per-IP rate limit counters share the table:
 *   PK = "WLRATE#<sha256(ip)>", SK = "<YYYY-MM-DD>"  (BR-local day, matches quota.ts)
 * Both rows carry an `expiresAt` (epoch seconds) for DDB TTL.
 *
 * IPs are hashed before any storage / logging per LGPD — rate limiting works
 * the same way (deterministic hash → same bucket per same IP).
 */

/** SHA-256 truncated to 16 hex chars. Same shape as log.ts hashSub. */
export function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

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
  /** Will be hashed before storage. */
  ip?: string;
  userAgent?: string;
};

/**
 * Idempotent upsert. First write returns `created: true`; a duplicate returns
 * `created: false` and preserves the original `addedAt` / metadata. `expiresAt`
 * is always refreshed so a long-lived waitlist row doesn't silently TTL out
 * before the user is invited.
 */
export async function addToWaitlist(input: WaitlistInput): Promise<{ created: boolean }> {
  const email = normalizeEmail(input.email);
  const expiresAt = Math.floor(Date.now() / 1000) + WAITLIST_TTL_DAYS * 24 * 3600;
  const now = new Date().toISOString();

  const setExprs = [
    '#addedAt = if_not_exists(#addedAt, :addedAt)',
    '#email = if_not_exists(#email, :email)',
    '#expiresAt = :expiresAt',
  ];
  const names: Record<string, string> = {
    '#addedAt': 'addedAt',
    '#email': 'email',
    '#expiresAt': 'expiresAt',
  };
  const values: Record<string, unknown> = {
    ':addedAt': now,
    ':email': email,
    ':expiresAt': expiresAt,
  };
  if (input.name) {
    setExprs.push('#name = if_not_exists(#name, :name)');
    names['#name'] = 'name';
    values[':name'] = input.name;
  }
  if (input.role) {
    setExprs.push('#role = if_not_exists(#role, :role)');
    names['#role'] = 'role';
    values[':role'] = input.role;
  }
  if (input.ip) {
    setExprs.push('#ipHash = if_not_exists(#ipHash, :ipHash)');
    names['#ipHash'] = 'ipHash';
    values[':ipHash'] = hashIp(input.ip);
  }
  if (input.userAgent) {
    setExprs.push('#userAgent = if_not_exists(#userAgent, :userAgent)');
    names['#userAgent'] = 'userAgent';
    values[':userAgent'] = input.userAgent;
  }

  // ALL_OLD returns the row as it was BEFORE this update.
  // - First write: no prior row → Attributes is undefined → created:true.
  // - Duplicate: prior row → Attributes contains the old values → created:false.
  const res = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: 'WAITLIST', SK: email },
      UpdateExpression: `SET ${setExprs.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: 'ALL_OLD',
    }),
  );
  return { created: res.Attributes === undefined };
}

export class RateLimitedError extends Error {
  constructor() {
    super('Waitlist rate limit hit');
    this.name = 'RateLimitedError';
  }
}

/**
 * Atomic counter per (hashed IP, BR-local day). Throws RateLimitedError when
 * the count would exceed `limit`. The IP is sha256-hashed before storage so
 * raw addresses never enter DDB partition keys.
 */
export async function incrementIpRate(ip: string, limit: number): Promise<{ count: number }> {
  const date = currentBRDate();
  const expiresAt = Math.floor(Date.now() / 1000) + RATE_LIMIT_TTL_DAYS * 24 * 3600;
  const ipKey = hashIp(ip);
  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `WLRATE#${ipKey}`, SK: date },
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
