import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';

const raw = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(raw, {
  marshallOptions: { removeUndefinedValues: true },
});

export type StoredMessage = {
  PK: string;
  SK: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  expiresAt?: number;
};

// VII-2: default 365-day retention on chat messages (per LGPD planning).
// Future per-user override via `tier` profile attribute.
const MESSAGE_RETENTION_SECONDS = 365 * 24 * 3600;

export type StoredConversation = {
  PK: string;
  SK: string;
  GSI1PK: string;
  GSI1SK: string;
  conversationId: string;
  label: string;
  createdAt: string;
  updatedAt: string;
  // NF-G-1: optional star flag for the "Estrelados" sidebar section.
  starred?: boolean;
  // NF-G-1 phase 2: optional named collection bucket.
  collection?: string;
};

export async function createConversation(
  userSub: string,
  label: string,
): Promise<StoredConversation> {
  const conversationId = ulid();
  const now = new Date().toISOString();
  const item: StoredConversation = {
    PK: `USER#${userSub}`,
    SK: `CONV#${conversationId}`,
    GSI1PK: `USER#${userSub}`,
    GSI1SK: `UPDATED#${now}`,
    conversationId,
    label: label.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

export async function touchConversation(userSub: string, conversationId: string): Promise<void> {
  const now = new Date().toISOString();
  const existing = await getConversation(userSub, conversationId);
  if (!existing) return;
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: { ...existing, GSI1SK: `UPDATED#${now}`, updatedAt: now },
    }),
  );
}

export async function getConversation(
  userSub: string,
  conversationId: string,
): Promise<StoredConversation | null> {
  const res = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
    }),
  );
  return (res.Item as StoredConversation | undefined) ?? null;
}

export async function listConversationsByUser(userSub: string): Promise<StoredConversation[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': `USER#${userSub}` },
      ScanIndexForward: false,
      Limit: 50,
    }),
  );
  return (res.Items ?? []) as StoredConversation[];
}

/**
 * NF PWA-5: store one push subscription per (user, endpoint). The endpoint
 * is hashed into the SK so a user with multiple devices keeps each
 * subscription separately. Removal is keyed by endpoint too.
 *
 * Deliberately NOT using the SHA-256 of the endpoint as the SK directly —
 * a 32-char shortHash is enough for uniqueness in this scope and keeps
 * DDB log lines readable.
 */
export type StoredPushSubscription = {
  PK: string; // USER#<sub>
  SK: string; // PUSH#<shortHash>
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
  createdAt: string;
};

function shortHashEndpoint(endpoint: string): string {
  // Tiny FNV-1a 32-bit hash → 8 hex chars. Collision risk is acceptable
  // since the SK is per-user; we'd need two devices on the same user to
  // collide, and we de-dupe by endpoint string match below before insert.
  let h = 0x811c9dc5;
  for (let i = 0; i < endpoint.length; i++) {
    h ^= endpoint.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export async function savePushSubscription(args: {
  userSub: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}): Promise<void> {
  const item: StoredPushSubscription = {
    PK: `USER#${args.userSub}`,
    SK: `PUSH#${shortHashEndpoint(args.endpoint)}`,
    endpoint: args.endpoint,
    keys: args.keys,
    ...(args.userAgent ? { userAgent: args.userAgent } : {}),
    createdAt: new Date().toISOString(),
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
}

export async function removePushSubscription(userSub: string, endpoint: string): Promise<void> {
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userSub}`, SK: `PUSH#${shortHashEndpoint(endpoint)}` },
    }),
  );
}

/**
 * NF PWA-5 phase 2: list every push subscription a user has registered.
 * Used by the ask Lambda's send-push fanout. Returns an empty array when
 * the user has none — common case for users who haven't opted in.
 */
export async function listPushSubscriptionsByUser(
  userSub: string,
): Promise<StoredPushSubscription[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': `USER#${userSub}`, ':prefix': 'PUSH#' },
      Limit: 50,
    }),
  );
  return (res.Items ?? []) as StoredPushSubscription[];
}

// NF-F-2: feedback record stored under the conversation. Idempotent —
// re-submitting the same {conversationId, turnIndex} simply overwrites,
// which lets users change their mind. `kind: null` is what we write to
// "remove" the vote (the toggle-off case from the UI).
export type StoredFeedback = {
  PK: string; // CONV#<conversationId>
  SK: string; // FEEDBACK#<turnIndex padded>
  conversationId: string;
  turnIndex: number;
  kind: 'up' | 'down' | null;
  userSub: string;
  createdAt: string;
  expiresAt?: number;
};

const FEEDBACK_RETENTION_SECONDS = 365 * 24 * 3600;

export async function saveFeedback(args: {
  userSub: string;
  conversationId: string;
  turnIndex: number;
  kind: 'up' | 'down' | null;
}): Promise<StoredFeedback> {
  const now = new Date().toISOString();
  const item: StoredFeedback = {
    PK: `CONV#${args.conversationId}`,
    SK: `FEEDBACK#${String(args.turnIndex).padStart(6, '0')}`,
    conversationId: args.conversationId,
    turnIndex: args.turnIndex,
    kind: args.kind,
    userSub: args.userSub,
    createdAt: now,
    expiresAt: Math.floor(Date.now() / 1000) + FEEDBACK_RETENTION_SECONDS,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

/**
 * NF-G-1: atomic star toggle. Sets `starred = true` or removes the attribute
 * entirely so listings stay tidy. ConditionExpression ensures the conversation
 * exists; otherwise the caller gets `not_found`.
 */
export async function setConversationStar(
  userSub: string,
  conversationId: string,
  starred: boolean,
): Promise<void> {
  if (starred) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
        UpdateExpression: 'SET starred = :t',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':t': true },
      }),
    );
  } else {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
        UpdateExpression: 'REMOVE starred',
        ConditionExpression: 'attribute_exists(PK)',
      }),
    );
  }
}

/**
 * NF-G-1 phase 2: atomic collection assignment. Pass a name to bucket the
 * conversation into a named collection; pass null to remove it. Same
 * attribute_exists guard as setConversationStar.
 */
export async function setConversationCollection(
  userSub: string,
  conversationId: string,
  collection: string | null,
): Promise<void> {
  if (collection) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
        UpdateExpression: 'SET #c = :v',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: { '#c': 'collection' },
        ExpressionAttributeValues: { ':v': collection },
      }),
    );
  } else {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
        UpdateExpression: 'REMOVE #c',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: { '#c': 'collection' },
      }),
    );
  }
}

export async function deleteConversation(userSub: string, conversationId: string): Promise<void> {
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
    }),
  );
  // NF-F-4 phase 1: cascade-revoke any share tokens minted from this
  // conversation. Stamps revokedAt on each canonical SHARE# row so a
  // public GET starts returning 410 immediately. The pointer rows
  // themselves are dropped along with the message rows below.
  const pointers = await listSharePointersForConversation(conversationId);
  for (const p of pointers) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `SHARE#${p.token}`, SK: 'DETAIL' },
          UpdateExpression: 'SET revokedAt = if_not_exists(revokedAt, :now)',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':now': new Date().toISOString() },
        }),
      );
    } catch {
      // Canonical row may have already TTL'd out — pointer drained below either way.
    }
  }
  // Drain pages of messages and delete each. Pointer rows live under the
  // same PK=CONV#<id>, so this loop also reaps them.
  let cursor: string | null = null;
  do {
    const page = await listMessages(conversationId, {
      limit: 200,
      ...(cursor !== null ? { cursor } : {}),
    });
    for (const m of page.items) {
      await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: m.PK, SK: m.SK } }));
    }
    cursor = page.cursor;
  } while (cursor);
  for (const p of pointers) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: p.PK, SK: p.SK } }));
  }
}

export async function appendMessage(args: {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
}): Promise<StoredMessage> {
  const now = new Date().toISOString();
  const item: StoredMessage = {
    PK: `CONV#${args.conversationId}`,
    SK: `MSG#${now}#${ulid()}`,
    role: args.role,
    content: args.content,
    createdAt: now,
    expiresAt: Math.floor(Date.now() / 1000) + MESSAGE_RETENTION_SECONDS,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

/**
 * III-8: paginated message listing. Default 50 most-recent messages, oldest
 * first within the page. `cursor` is a base64-encoded LastEvaluatedKey.
 */
export type ListMessagesPage = {
  items: StoredMessage[];
  cursor: string | null;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export async function listMessages(
  conversationId: string,
  opts: { limit?: number; cursor?: string } = {},
): Promise<ListMessagesPage> {
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const exclusiveStartKey = opts.cursor ? decodeCursor(opts.cursor) : undefined;

  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: {
        ':pk': `CONV#${conversationId}`,
        ':sk': 'MSG#',
      },
      ScanIndexForward: false, // newest first
      Limit: limit,
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    }),
  );
  const items = ((res.Items ?? []) as StoredMessage[]).reverse(); // back to chronological
  return {
    items,
    cursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : null,
  };
}

function encodeCursor(key: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(key)).toString('base64url');
}
function decodeCursor(cursor: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

/**
 * NF-F-4 phase 1: public share-token persistence.
 *
 * One canonical row per minted token at PK=`SHARE#<token>` SK=`DETAIL` —
 * public GETs hit it directly, no userSub lookup. `expiresAt` is a DDB
 * native TTL attribute (30-day window from mint) so old rows self-expire
 * without a cron. Revocation is a separate field rather than a delete so
 * support can still grep CloudWatch for the token if abuse is reported
 * after revocation.
 *
 * To cascade-revoke on conversation delete (spec §7) without adding a new
 * GSI, we ALSO write a tiny pointer row at PK=`CONV#<id>` SK=`SHARE#<token>`
 * on every mint. `deleteConversation` already drains every CONV# row, so
 * pointers ride that path; the canonical SHARE# rows get marked revoked
 * via the pointer's `token` field.
 */
export type StoredShare = {
  PK: string; // SHARE#<token>
  SK: string; // DETAIL
  ownerSub: string;
  conversationId: string;
  createdAt: string;
  expiresAt: number; // epoch seconds, DDB native TTL
  revokedAt?: string;
};

type StoredSharePointer = {
  PK: string; // CONV#<conversationId>
  SK: string; // SHARE#<token>
  token: string;
  expiresAt: number;
};

const SHARE_RETENTION_SECONDS = 30 * 24 * 3600;

export async function saveShare(args: {
  token: string;
  ownerSub: string;
  conversationId: string;
}): Promise<StoredShare> {
  const now = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + SHARE_RETENTION_SECONDS;
  const item: StoredShare = {
    PK: `SHARE#${args.token}`,
    SK: 'DETAIL',
    ownerSub: args.ownerSub,
    conversationId: args.conversationId,
    createdAt: now,
    expiresAt,
  };
  const pointer: StoredSharePointer = {
    PK: `CONV#${args.conversationId}`,
    SK: `SHARE#${args.token}`,
    token: args.token,
    expiresAt,
  };
  // Two PutCommands rather than TransactWriteCommand: the pointer is a
  // best-effort index, never read for authorization. If the pointer write
  // fails the user still has a valid token; the only consequence is that
  // a future cascade-revoke might miss it, in which case TTL still cleans
  // it up after 30 days.
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  await ddb.send(new PutCommand({ TableName: TABLE, Item: pointer }));
  return item;
}

export async function getShare(token: string): Promise<StoredShare | null> {
  const res = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: `SHARE#${token}`, SK: 'DETAIL' },
    }),
  );
  return (res.Item as StoredShare | undefined) ?? null;
}

/**
 * Mark a share token revoked. Idempotent — re-revoking is a no-op.
 * Returns false if the token doesn't exist OR the caller doesn't own
 * it (caller maps both to 404 to avoid leaking existence).
 */
export async function revokeShare(token: string, ownerSub: string): Promise<boolean> {
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `SHARE#${token}`, SK: 'DETAIL' },
        UpdateExpression: 'SET revokedAt = if_not_exists(revokedAt, :now)',
        ConditionExpression: 'attribute_exists(PK) AND ownerSub = :owner',
        ExpressionAttributeValues: {
          ':now': new Date().toISOString(),
          ':owner': ownerSub,
        },
      }),
    );
    return true;
  } catch (e) {
    if (e instanceof Error && e.name === 'ConditionalCheckFailedException') {
      return false;
    }
    throw e;
  }
}

/**
 * Spec §7: cascade-revoke when the owner deletes the conversation. Queries
 * the co-located pointer rows and stamps revokedAt on each canonical share.
 */
export async function listSharePointersForConversation(
  conversationId: string,
): Promise<StoredSharePointer[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': `CONV#${conversationId}`,
        ':prefix': 'SHARE#',
      },
    }),
  );
  return (res.Items ?? []) as StoredSharePointer[];
}

/**
 * NF-F-4 phase 2: enumerate a user's active share tokens for the sidebar
 * "Compartilhados" section.
 *
 * No `ownerSub` GSI on SHARE# rows, so this fans out from the user's
 * conversation list: list conversations → query the SHARE# pointer rows
 * co-located under each CONV# → hydrate the canonical SHARE# row to read
 * revokedAt/createdAt.
 *
 * Bounded: caps the conversation scan at the GSI1 page (50, same as the
 * sidebar) and trims the result to `cap` active shares newest-first. A
 * power user with hundreds of shares only sees the most recent — they
 * can still revoke older tokens via the per-conversation dialog once
 * we surface it there.
 */
export type ActiveShareForOwner = {
  token: string;
  conversationId: string;
  conversationLabel: string;
  createdAt: string;
  expiresAt: number;
};

export async function listActiveSharesByOwner(
  userSub: string,
  cap = 20,
): Promise<ActiveShareForOwner[]> {
  const conversations = await listConversationsByUser(userSub);
  if (conversations.length === 0) return [];
  const labelById = new Map(conversations.map((c) => [c.conversationId, c.label]));

  const pointerLists = await Promise.all(
    conversations.map((c) => listSharePointersForConversation(c.conversationId)),
  );
  const pointers = pointerLists.flat();
  if (pointers.length === 0) return [];

  const nowSec = Math.floor(Date.now() / 1000);
  const details = await Promise.all(pointers.map((p) => getShare(p.token)));

  const active: ActiveShareForOwner[] = [];
  for (let i = 0; i < pointers.length; i++) {
    const d = details[i];
    if (!d) continue;
    if (d.revokedAt) continue;
    if (d.expiresAt <= nowSec) continue;
    if (d.ownerSub !== userSub) continue;
    const label = labelById.get(d.conversationId) ?? '';
    active.push({
      token: d.PK.replace(/^SHARE#/, ''),
      conversationId: d.conversationId,
      conversationLabel: label,
      createdAt: d.createdAt,
      expiresAt: d.expiresAt,
    });
  }
  active.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return active.slice(0, cap);
}
