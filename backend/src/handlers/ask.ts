import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { buildHistoryFromStored, runChat } from '../lib/claude';
import {
  appendMessage,
  createConversation,
  getConversation,
  listMessages,
  touchConversation,
} from '../lib/ddb';
import { type ErrorCode, classifyError, userFacingError } from '../lib/errors';
import { Logger } from '../lib/log';
import { configurePortal } from '../lib/portal';
import { QuotaExceededError, dailyLimitFor, incrementUserQuota } from '../lib/quota';
import { getApiKeys } from '../lib/secrets';
import { isUlid } from '../lib/validate';

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.com',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function ok(body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(body) };
}

function err(
  code: ErrorCode,
  extra?: { headers?: Record<string, string> },
): APIGatewayProxyStructuredResultV2 {
  const e = userFacingError(code, extra);
  return {
    statusCode: e.statusCode,
    headers: { ...corsHeaders, ...(e.headers ?? {}) },
    body: JSON.stringify(e.body),
  };
}

let bootstrapped = false;
async function bootstrap() {
  if (bootstrapped) return;
  const { portalApiKey } = await getApiKeys();
  configurePortal(portalApiKey);
  bootstrapped = true;
}

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const startedAt = Date.now();
  const requestId = event.requestContext.requestId;
  const log = new Logger({ requestId, route: 'POST /ask' });

  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  const sub = event.requestContext.authorizer?.jwt?.claims?.sub as string | undefined;
  if (!sub) return err('auth');
  const requestLog = log.with({ sub });

  let body: { conversationId?: string; question?: string };
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return err('validation');
  }
  const question = (body.question ?? '').trim();
  if (!question) return err('validation');
  if (question.length > 2_000) return err('validation');

  // III-4: ULID format validation prevents IDOR-via-crafted-id at the boundary.
  // Even with valid ULID format, the actual cross-user check is enforced by
  // `getConversation(sub, id)` always querying with PK=USER#<sub>.
  const conversationIdIn = body.conversationId;
  if (conversationIdIn !== undefined && !isUlid(conversationIdIn)) {
    return err('validation');
  }

  // III-1: per-user daily quota. Atomic, fails closed on over-limit.
  try {
    await incrementUserQuota(sub, dailyLimitFor(sub));
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      return err('quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
    }
    requestLog.error('quota increment failed', { error: e });
    return err('internal');
  }

  await bootstrap();
  const { anthropicApiKey } = await getApiKeys();

  let conversation =
    conversationIdIn !== undefined ? await getConversation(sub, conversationIdIn) : null;

  if (!conversation) {
    conversation = await createConversation(sub, question);
    requestLog.info('conversation created', { conversationId: conversation.conversationId });
  }

  const convoLog = requestLog.with({});
  const stored = await listMessages(conversation.conversationId);
  const history = buildHistoryFromStored(
    stored.items.map((m) => ({ role: m.role, content: m.content })),
  );

  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'user',
    content: question,
  });

  let result: Awaited<ReturnType<typeof runChat>>;
  try {
    result = await runChat({ apiKey: anthropicApiKey, history, question, logger: convoLog });
  } catch (e) {
    convoLog.error('runChat failed', {
      conversationId: conversation.conversationId,
      error: e,
    });
    return err(classifyError(e));
  }

  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'assistant',
    content: JSON.stringify(result.answer),
  });
  await touchConversation(sub, conversation.conversationId);

  const asOf = new Intl.DateTimeFormat('pt-BR').format(new Date());

  convoLog.info('ask complete', {
    conversationId: conversation.conversationId,
    latencyMs: Date.now() - startedAt,
    blocks: result.answer.blocks.length,
    sources: result.answer.sources.length,
  });

  return ok({
    conversationId: conversation.conversationId,
    blocks: result.answer.blocks,
    sources: result.answer.sources,
    asOf,
  });
};
