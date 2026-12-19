import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const QUOTA_TTL_DAYS = 7;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

/**
 * São Paulo time is UTC-3. We bucket quota counters per BR-local day so a
 * user's window resets at midnight in their actual timezone.
 */
export function currentBRDate(now: Date = new Date()): string {
  // Shift UTC → BR-local by subtracting 3h, then take the date part.
  const br = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const yyyy = br.getUTCFullYear();
  const mm = String(br.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(br.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Seconds until the next BR-local midnight (i.e., 03:00 UTC the next BR day).
 * Used as the `Retry-After` header on 429 responses.
 */
export function secondsUntilNextBRMidnight(now: Date = new Date()): number {
  const nextMidnightUTC = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 0, 0, 0),
  );
  if (nextMidnightUTC.getTime() <= now.getTime()) {
    nextMidnightUTC.setUTCDate(nextMidnightUTC.getUTCDate() + 1);
  }
  return Math.floor((nextMidnightUTC.getTime() - now.getTime()) / 1000);
}

export class QuotaExceededError extends Error {
  readonly retryAfterSeconds: number;
  readonly limit: number;
  constructor(limit: number, retryAfterSeconds: number) {
    super(`Quota exceeded (limit=${limit})`);
    this.name = 'QuotaExceededError';
    this.limit = limit;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * III-1: atomically increment the user's daily question counter and reject
 * if the resulting count would exceed `limit`. Conditional update means the
 * over-limit case never increments — accurate accounting under concurrent
 * requests from the same user.
 *
 * Counter is per BR-local day, with a 7-day TTL so old buckets self-clean.
 */
export async function incrementUserQuota(
  userSub: string,
  limit: number,
): Promise<{ count: number }> {
  const date = currentBRDate();
  const expiresAt = Math.floor(Date.now() / 1000) + QUOTA_TTL_DAYS * 24 * 3600;

  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `QUOTA#${date}` },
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
      throw new QuotaExceededError(limit, secondsUntilNextBRMidnight());
    }
    throw e;
  }
}

/**
 * Give back one unit of today's quota after a request that failed on our side
 * (Bedrock/Portal/DynamoDB error), so users aren't charged for our outages.
 * Conditional on count > 0 so a refund can never drive the counter negative.
 * Best-effort: failures are swallowed — a lost refund is cheaper than a 500.
 */
export async function refundUserQuota(userSub: string): Promise<void> {
  if (isQuotaExempt(userSub)) return;
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `QUOTA#${currentBRDate()}` },
        UpdateExpression: 'SET #count = #count - :one',
        ConditionExpression: '#count > :zero',
        ExpressionAttributeNames: { '#count': 'count' },
        ExpressionAttributeValues: { ':one': 1, ':zero': 0 },
      }),
    );
  } catch {
    // best-effort
  }
}

/**
 * Resolve the daily question limit for a user. Default: 5 (free tier).
 * Future: read `tier` attribute from the user profile (press → 50, admin → ∞).
 */
export function dailyLimitFor(_userSub: string): number {
  const fromEnv = Number.parseInt(process.env.ASK_DAILY_LIMIT ?? '5', 10);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 5;
}

/**
 * Cognito `sub`s with no daily limit (the owner). Matched on `sub`, not email:
 * the sub is immutable, so the exemption can't be claimed by changing an
 * account's email. Comma-separated in QUOTA_EXEMPT_SUBS.
 */
export function isQuotaExempt(userSub: string): boolean {
  return (process.env.QUOTA_EXEMPT_SUBS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(userSub);
}

/** Charge one question against today's quota, unless the user is exempt. */
export async function chargeQuota(userSub: string): Promise<void> {
  if (isQuotaExempt(userSub)) return;
  await incrementUserQuota(userSub, dailyLimitFor(userSub));
}
