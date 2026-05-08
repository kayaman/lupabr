import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * NF-D-1: anonymous trending-topic counter.
 *
 * Keyed as PK=TREND#YYYY-WW (ISO week), SK=TOPIC#<slug>. Only the slug
 * (kebab-case, max 40 chars) is stored — never the raw user question.
 * 90-day TTL via the table's existing `expiresAt` config.
 */

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const TTL_SECONDS = 90 * 24 * 3600;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const SLUG_RE = /^[a-z0-9-]{2,40}$/;

export function isValidSlug(s: unknown): s is string {
  return typeof s === 'string' && SLUG_RE.test(s);
}

/** ISO 8601 week key, e.g. 2026-19. Uses UTC; week-1 = first week with Thursday. */
export function weekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-${String(weekNum).padStart(2, '0')}`;
}

/** Convert "saude-diarias" → "Saúde diárias" (best-effort, no diacritics restore). */
function slugToLabel(slug: string): string {
  return slug
    .split('-')
    .map((s) => (s ? s[0]!.toUpperCase() + s.slice(1) : s))
    .join(' ');
}

export async function incrementTopic(slug: string): Promise<void> {
  if (!isValidSlug(slug)) return;
  const week = weekKey();
  const expiresAt = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `TREND#${week}`, SK: `TOPIC#${slug}` },
      UpdateExpression: 'ADD #count :one SET #expiresAt = :expiresAt, #slug = :slug',
      ExpressionAttributeNames: {
        '#count': 'count',
        '#expiresAt': 'expiresAt',
        '#slug': 'slug',
      },
      ExpressionAttributeValues: {
        ':one': 1,
        ':expiresAt': expiresAt,
        ':slug': slug,
      },
    }),
  );
}

export type TrendingItem = { slug: string; count: number; label: string };

export async function topTrending(limit = 5, week?: string): Promise<TrendingItem[]> {
  const w = week ?? weekKey();
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: { ':pk': `TREND#${w}`, ':sk': 'TOPIC#' },
    }),
  );
  const items = (res.Items ?? []) as { slug: string; count: number }[];
  return items
    .filter((it) => isValidSlug(it.slug))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map(({ slug, count }) => ({ slug, count, label: slugToLabel(slug) }));
}
