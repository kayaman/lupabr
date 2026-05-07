#!/usr/bin/env node
/**
 * Closed-beta allowlist admin CLI.
 *
 *   node backend/scripts/allowlist.mjs add email m@rco.sh
 *   node backend/scripts/allowlist.mjs add phone +5511999999999
 *   node backend/scripts/allowlist.mjs remove email m@rco.sh
 *   node backend/scripts/allowlist.mjs list email
 *   node backend/scripts/allowlist.mjs list phone
 *
 * Uses the local AWS credentials from your shell. Region defaults to
 * us-east-1; override with AWS_REGION.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.DDB_TABLE ?? 'lupabr-prod';
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const KINDS = ['email', 'phone'];

function normalize(kind, value) {
  return kind === 'email' ? value.trim().toLowerCase() : value.trim();
}

function assertKind(kind) {
  if (!KINDS.includes(kind)) {
    fail(`unknown kind "${kind}" — expected: email | phone`);
  }
}

function assertValue(kind, value) {
  if (kind === 'phone' && !/^\+\d{10,15}$/.test(value)) {
    fail(`phone must be E.164 (e.g. +5511999999999) — got "${value}"`);
  }
  if (kind === 'email' && !value.includes('@')) {
    fail(`email looks invalid — got "${value}"`);
  }
}

function fail(msg) {
  console.error(`error: ${msg}`);
  process.exit(2);
}

async function add(kind, raw, note) {
  assertKind(kind);
  const value = normalize(kind, raw);
  assertValue(kind, value);
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        PK: `ALLOW#${kind}`,
        SK: value,
        kind,
        value,
        addedAt: new Date().toISOString(),
        addedBy: process.env.USER ?? 'cli',
        ...(note ? { note } : {}),
      },
    }),
  );
  console.log(`+ ${kind}: ${value}`);
}

async function remove(kind, raw) {
  assertKind(kind);
  const value = normalize(kind, raw);
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: `ALLOW#${kind}`, SK: value },
    }),
  );
  console.log(`- ${kind}: ${value}`);
}

async function list(kind) {
  assertKind(kind);
  const items = [];
  let cursor;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `ALLOW#${kind}` },
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      }),
    );
    for (const it of res.Items ?? []) items.push(it);
    cursor = res.LastEvaluatedKey;
  } while (cursor);
  if (items.length === 0) {
    console.log(`(no ${kind}s on the allowlist)`);
    return;
  }
  for (const it of items) {
    const note = it.note ? ` — ${it.note}` : '';
    const by = it.addedBy ? ` [${it.addedBy}]` : '';
    console.log(`${it.SK}\t${it.addedAt ?? '?'}${by}${note}`);
  }
}

const [, , cmd, kind, value, ...rest] = process.argv;

try {
  switch (cmd) {
    case 'add':
      if (!kind || !value) fail('usage: add <email|phone> <value> [note]');
      await add(kind, value, rest.join(' ') || undefined);
      break;
    case 'remove':
    case 'rm':
    case 'delete':
      if (!kind || !value) fail('usage: remove <email|phone> <value>');
      await remove(kind, value);
      break;
    case 'list':
    case 'ls':
      if (!kind) fail('usage: list <email|phone>');
      await list(kind);
      break;
    default:
      console.error(
        `usage:
  add    <email|phone> <value> [note]
  remove <email|phone> <value>
  list   <email|phone>`,
      );
      process.exit(2);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
