import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';

/**
 * Closed-beta allowlist. Sign-ups are rejected at the PreSignUp Cognito
 * trigger unless the user's email AND phone are both present in the allowlist.
 *
 * Storage: same DDB single-table, keyed as
 *   PK = "ALLOW#email" | "ALLOW#phone"
 *   SK = normalized value
 * with attributes { addedAt, addedBy, note? }.
 */

export type AllowKind = 'email' | 'phone';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

/** Normalize an allowlist value to its canonical storage form. */
export function normalize(kind: AllowKind, value: string): string {
  return kind === 'email' ? value.trim().toLowerCase() : value.trim();
}

const E164 = /^\+\d{10,15}$/;
export function isE164(s: string): boolean {
  return E164.test(s);
}

/** Truthy iff the (kind, value) is on the allowlist. */
export async function isOnAllowlist(kind: AllowKind, rawValue: string): Promise<boolean> {
  const value = normalize(kind, rawValue);
  if (!value) return false;
  const res = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `ALLOW#${kind}`, SK: value },
      ProjectionExpression: 'PK',
    }),
  );
  return res.Item !== undefined;
}

export type AllowlistEntry = {
  kind: AllowKind;
  value: string;
  addedAt: string;
  addedBy?: string;
  note?: string;
};

export async function addToAllowlist(
  kind: AllowKind,
  rawValue: string,
  opts: { addedBy?: string; note?: string } = {},
): Promise<AllowlistEntry> {
  const value = normalize(kind, rawValue);
  if (kind === 'phone' && !isE164(value)) {
    throw new Error(`Phone must be E.164 (got "${rawValue}")`);
  }
  if (kind === 'email' && !value.includes('@')) {
    throw new Error(`Email looks invalid (got "${rawValue}")`);
  }
  const item: AllowlistEntry & { PK: string; SK: string } = {
    PK: `ALLOW#${kind}`,
    SK: value,
    kind,
    value,
    addedAt: new Date().toISOString(),
    ...(opts.addedBy ? { addedBy: opts.addedBy } : {}),
    ...(opts.note ? { note: opts.note } : {}),
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return {
    kind,
    value,
    addedAt: item.addedAt,
    ...(opts.addedBy ? { addedBy: opts.addedBy } : {}),
    ...(opts.note ? { note: opts.note } : {}),
  };
}

export async function removeFromAllowlist(kind: AllowKind, rawValue: string): Promise<boolean> {
  const value = normalize(kind, rawValue);
  const before = await isOnAllowlist(kind, value);
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: `ALLOW#${kind}`, SK: value },
    }),
  );
  return before;
}

export async function listAllowlist(kind: AllowKind): Promise<AllowlistEntry[]> {
  const items: AllowlistEntry[] = [];
  let cursor: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `ALLOW#${kind}` },
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }),
    );
    for (const it of res.Items ?? []) {
      items.push({
        kind,
        value: String(it.SK),
        addedAt: String(it.addedAt ?? ''),
        ...(it.addedBy ? { addedBy: String(it.addedBy) } : {}),
        ...(it.note ? { note: String(it.note) } : {}),
      });
    }
    cursor = res.LastEvaluatedKey;
  } while (cursor);
  return items;
}
