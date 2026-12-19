import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const TTL_SECONDS = 24 * 3600;
/**
 * A PENDING row older than this is a job that died without reporting (e.g.
 * Lambda timeout). Pollers see it as failed and the owner may reclaim it.
 * Must exceed the ask Lambda timeout (90s).
 */
export const JOB_STALE_SECONDS = 150;

const nowEpoch = () => Math.floor(Date.now() / 1000);

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

/**
 * III-6: idempotency keys for /ask. Ensures a client retry of the same logical
 * request returns the original result (and doesn't double-charge the user).
 *
 * Keys live as items: PK=`IDEM#<key>`, SK=`-`. State machine:
 *   - PENDING: claim taken; the async /ask job is running
 *   - DONE:    finalized; return cached result
 *   - FAILED:  the job failed with `errorCode`; the owner may claim it again
 *
 * The row doubles as the /ask job record: the client polls it by key via
 * GET /ask/{key} (see `readJob`).
 *
 * TTL field expires the row 24h after creation.
 */

const IDEM_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function isValidIdempotencyKey(s: unknown): s is string {
  return typeof s === 'string' && IDEM_KEY_RE.test(s);
}

export type IdempotencyOutcome<T> =
  | { status: 'fresh'; userSub: string }
  | { status: 'in_flight' }
  | { status: 'cached'; result: T };

/**
 * Atomically claim an idempotency key for `userSub`. If another request
 * already owns the key, return the cached result (DONE) or signal in-flight.
 */
export async function claimIdempotency<T = unknown>(
  key: string,
  userSub: string,
): Promise<IdempotencyOutcome<T>> {
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK: `IDEM#${key}`,
          SK: '-',
          status: 'PENDING',
          userSub,
          createdAt: new Date().toISOString(),
          createdAtEpoch: nowEpoch(),
          expiresAt: nowEpoch() + TTL_SECONDS,
        },
        // Fresh key, or the owner retrying a job that failed or went stale.
        ConditionExpression:
          'attribute_not_exists(PK) OR (userSub = :sub AND (#status = :failed OR (#status = :pending AND createdAtEpoch < :stale)))',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':sub': userSub,
          ':failed': 'FAILED',
          ':pending': 'PENDING',
          ':stale': nowEpoch() - JOB_STALE_SECONDS,
        },
      }),
    );
    return { status: 'fresh', userSub };
  } catch (e) {
    if (!(e instanceof Error && e.name === 'ConditionalCheckFailedException')) throw e;
  }

  // Lost the race — read the existing row.
  const existing = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `IDEM#${key}`, SK: '-' },
    }),
  );
  const item = existing.Item as { status?: string; userSub?: string; result?: T } | undefined;
  if (!item) return { status: 'in_flight' };
  // Defense-in-depth: a key claimed by a different user must not return a
  // cached result to a stranger.
  if (item.userSub !== userSub) return { status: 'in_flight' };
  if (item.status === 'DONE' && item.result !== undefined) {
    return { status: 'cached', result: item.result };
  }
  return { status: 'in_flight' };
}

/**
 * Mark a previously-claimed key as DONE and store the result.
 */
export async function completeIdempotency<T>(key: string, result: T): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `IDEM#${key}`, SK: '-' },
      UpdateExpression: 'SET #status = :done, #result = :result',
      ExpressionAttributeNames: { '#status': 'status', '#result': 'result' },
      ExpressionAttributeValues: { ':done': 'DONE', ':result': result },
    }),
  );
}

/**
 * Drop a claimed key so a retry with the same key runs fresh (e.g. after a
 * transient failure). Deleting — rather than marking FAILED — matters:
 * `claimIdempotency` uses `attribute_not_exists(PK)`, so any row left behind
 * would make every retry look `in_flight` until the 24h TTL.
 *
 * Only the owner's PENDING claim is removed; a DONE result is never dropped.
 */
export async function releaseIdempotency(key: string, userSub: string): Promise<void> {
  try {
    await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { PK: `IDEM#${key}`, SK: '-' },
        ConditionExpression: '#status = :pending AND userSub = :sub',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':pending': 'PENDING', ':sub': userSub },
      }),
    );
  } catch (e) {
    if (e instanceof Error && e.name === 'ConditionalCheckFailedException') return;
    throw e;
  }
}

/**
 * Record that the async job for `key` failed, so pollers can stop and show
 * the error. The owner can claim the key again to retry.
 */
export async function failIdempotency(key: string, errorCode: string): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `IDEM#${key}`, SK: '-' },
      UpdateExpression: 'SET #status = :failed, errorCode = :code',
      ConditionExpression: '#status = :pending',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':failed': 'FAILED', ':pending': 'PENDING', ':code': errorCode },
    }),
  );
}

export type JobState<T> =
  | { status: 'pending' }
  | { status: 'done'; result: T }
  | { status: 'failed'; errorCode: string }
  | { status: 'not_found' };

/**
 * Read the job state for GET /ask/{key}. A key owned by another user reads
 * as not_found so job ids can't be probed across accounts.
 */
export async function readJob<T = unknown>(key: string, userSub: string): Promise<JobState<T>> {
  const res = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK: `IDEM#${key}`, SK: '-' } }),
  );
  const item = res.Item as
    | { status?: string; userSub?: string; result?: T; errorCode?: string; createdAtEpoch?: number }
    | undefined;
  if (!item || item.userSub !== userSub) return { status: 'not_found' };
  if (item.status === 'DONE' && item.result !== undefined) {
    return { status: 'done', result: item.result };
  }
  if (item.status === 'FAILED')
    return { status: 'failed', errorCode: item.errorCode ?? 'internal' };
  if ((item.createdAtEpoch ?? 0) < nowEpoch() - JOB_STALE_SECONDS) {
    return { status: 'failed', errorCode: 'internal' };
  }
  return { status: 'pending' };
}
