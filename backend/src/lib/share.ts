import { randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { currentBRDate, secondsUntilNextBRMidnight } from './quota';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const SHARE_QUOTA_TTL_DAYS = 7;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

/**
 * NF-F-4 phase 1.
 *
 * Token format: `SHARE-<YYYY>-W<WW>-<22 chars Crockford base32>`. The prefix
 * is non-secret — it's there so support / abuse-response can grep CloudWatch
 * by year+ISO-week without cracking the random portion. Only the trailing 22
 * characters carry entropy (16 random bytes = 128 bits, base32 packs as
 * ⌈128/5⌉=26 chars padded; we drop padding and take 22 to keep URLs short
 * while preserving 110 bits of usable entropy — concretely unguessable).
 */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function isoWeek(date: Date): { year: number; week: number } {
  // ISO-8601 week numbering: weeks start Monday, week 1 is the week with the
  // first Thursday of the year. Standard recipe via Date arithmetic.
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = target.valueOf();
  target.setUTCMonth(0, 1);
  if (target.getUTCDay() !== 4) {
    target.setUTCMonth(0, 1 + ((4 - target.getUTCDay() + 7) % 7));
  }
  const week = 1 + Math.ceil((firstThursday - target.valueOf()) / (7 * 24 * 3600 * 1000));
  // ISO week-year can differ from calendar year for the last/first days of Dec/Jan.
  const isoYear = new Date(firstThursday).getUTCFullYear();
  return { year: isoYear, week };
}

function encodeCrockfordBase32(buf: Buffer): string {
  // Pack 5 bits per char from the byte buffer, MSB first.
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET[(value >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    out += CROCKFORD_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return out;
}

/** Cryptographically random share token. Exposed for tests. */
export function mintShareToken(now: Date = new Date()): string {
  const { year, week } = isoWeek(now);
  const random = encodeCrockfordBase32(randomBytes(16)).slice(0, 22);
  const w = String(week).padStart(2, '0');
  return `SHARE-${year}-W${w}-${random}`;
}

/**
 * Loose validator for incoming tokens at the API boundary. Catches obvious
 * garbage (length, charset, prefix) before we hit DDB. NOT a security check —
 * the auth credential is the random suffix, validated by simply existing in
 * the table.
 */
export function isPlausibleShareToken(s: string): boolean {
  if (typeof s !== 'string') return false;
  if (s.length < 28 || s.length > 40) return false;
  if (!s.startsWith('SHARE-')) return false;
  // YYYY and WW are easy to assert; the random tail must be Crockford base32.
  const m = s.match(/^SHARE-(\d{4})-W(\d{2})-([0-9A-HJKMNP-TV-Z]{22})$/);
  return m !== null;
}

/**
 * Spec §10.1: log a structured warning when the question text matches the
 * Brazilian CPF format. Don't block — citizens type CPFs by reflex and most
 * 11-digit numbers in transparency data are real (orgão IDs, contract values).
 * Telemetry only, revisit after 30 days.
 */
const CPF_RE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/;
export function looksLikeCPF(text: string): boolean {
  return CPF_RE.test(text);
}

export class ShareQuotaExceededError extends Error {
  readonly retryAfterSeconds: number;
  readonly limit: number;
  constructor(limit: number, retryAfterSeconds: number) {
    super(`Share-mint quota exceeded (limit=${limit})`);
    this.name = 'ShareQuotaExceededError';
    this.limit = limit;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Spec §7: cap mints at 5 per user per BR-local day. Atomic DDB update with
 * a conditional check — over-limit calls never increment, mirroring the
 * pattern from `lib/quota.ts:incrementUserQuota`.
 */
export async function incrementShareMintQuota(
  userSub: string,
  limit = 5,
): Promise<{ count: number }> {
  const date = currentBRDate();
  const expiresAt = Math.floor(Date.now() / 1000) + SHARE_QUOTA_TTL_DAYS * 24 * 3600;

  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `SHARE-MINTS#${date}` },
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
      throw new ShareQuotaExceededError(limit, secondsUntilNextBRMidnight());
    }
    throw e;
  }
}
