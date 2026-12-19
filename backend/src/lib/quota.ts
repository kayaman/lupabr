import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const QUOTA_TTL_DAYS = 7;

/**
 * Daily per-user budget in usage units: input tokens + OUTPUT_WEIGHT x output
 * tokens. Output costs several times more than input, and our input is
 * mostly the system prompt re-sent each tool round, so weighting output keeps
 * the budget close to real cost. Default 300k ≈ 5 typical answers (~60k each).
 */
const OUTPUT_WEIGHT = Number.parseInt(process.env.OUTPUT_TOKEN_WEIGHT ?? '4', 10);
const DEFAULT_DAILY_UNITS = 300_000;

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
    super(`Daily usage budget exhausted (limit=${limit} units)`);
    this.name = 'QuotaExceededError';
    this.limit = limit;
    this.retryAfterSeconds = retryAfterSeconds;
  }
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

export function usageUnits(u: { inputTokens: number; outputTokens: number }): number {
  return Math.max(0, Math.round(u.inputTokens + OUTPUT_WEIGHT * u.outputTokens));
}

export function dailyUnitLimit(): number {
  const v = Number.parseInt(process.env.DAILY_UNIT_LIMIT ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_DAILY_UNITS;
}

export type UsageSnapshot = {
  /** Units used today (BR-local day). */
  used: number;
  /** Daily budget; null when the user has no limit. */
  limit: number | null;
  /** ISO timestamp of the next reset (midnight BRT). */
  resetsAt: string;
};

const usageKey = (userSub: string) => ({
  PK: `USER#${userSub}`,
  SK: `USAGE#${currentBRDate()}`,
});

function snapshot(userSub: string, used: number): UsageSnapshot {
  return {
    used,
    limit: isQuotaExempt(userSub) ? null : dailyUnitLimit(),
    resetsAt: new Date(Date.now() + secondsUntilNextBRMidnight() * 1000).toISOString(),
  };
}

export async function getUsage(userSub: string): Promise<UsageSnapshot> {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: usageKey(userSub) }));
  return snapshot(userSub, Number((res.Item as { units?: number } | undefined)?.units ?? 0));
}

/**
 * Refuse new work once today's budget is spent. This is a pre-check: the
 * cost of a request is only known after it runs, so a user can overshoot by
 * at most the requests already in flight. Exempt users always pass.
 */
export async function assertWithinBudget(userSub: string): Promise<void> {
  if (isQuotaExempt(userSub)) return;
  const { used, limit } = await getUsage(userSub);
  if (limit !== null && used >= limit) {
    throw new QuotaExceededError(limit, secondsUntilNextBRMidnight());
  }
}

/**
 * Add a finished request's token usage to today's total (atomic ADD, so
 * concurrent requests can't lose updates). Recorded for exempt users too,
 * so the owner can see what a day costs. Only successful answers are
 * recorded: a failure on our side doesn't spend the user's budget.
 */
export async function recordUsage(
  userSub: string,
  usage: { inputTokens: number; outputTokens: number },
): Promise<UsageSnapshot> {
  const res = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: usageKey(userSub),
      UpdateExpression:
        'ADD units :u, inputTokens :in, outputTokens :out, requests :one SET expiresAt = :exp',
      ExpressionAttributeValues: {
        ':u': usageUnits(usage),
        ':in': usage.inputTokens,
        ':out': usage.outputTokens,
        ':one': 1,
        ':exp': Math.floor(Date.now() / 1000) + QUOTA_TTL_DAYS * 24 * 3600,
      },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  return snapshot(userSub, Number((res.Attributes as { units?: number } | undefined)?.units ?? 0));
}
