import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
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
};

export type StoredConversation = {
  PK: string;
  SK: string;
  GSI1PK: string;
  GSI1SK: string;
  conversationId: string;
  label: string;
  createdAt: string;
  updatedAt: string;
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

export async function deleteConversation(userSub: string, conversationId: string): Promise<void> {
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: `USER#${userSub}`, SK: `CONV#${conversationId}` },
    }),
  );
  const messages = await listMessages(conversationId);
  for (const m of messages) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: m.PK, SK: m.SK } }));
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
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

export async function listMessages(conversationId: string): Promise<StoredMessage[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: {
        ':pk': `CONV#${conversationId}`,
        ':sk': 'MSG#',
      },
      ScanIndexForward: true,
    }),
  );
  return (res.Items ?? []) as StoredMessage[];
}
