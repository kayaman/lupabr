import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { isAdmin } from '../lib/admin';
import { buildHistoryFromStored, runChat, runSimplify } from '../lib/claude';
import {
  appendMessage,
  createConversation,
  getConversation,
  listMessages,
  touchConversation,
} from '../lib/ddb';
import { type ErrorCode, classifyError, userFacingError } from '../lib/errors';
import {
  claimIdempotency,
  completeIdempotency,
  isValidIdempotencyKey,
  releaseIdempotency,
} from '../lib/idempotency';
import { Logger } from '../lib/log';
import { configurePortal } from '../lib/portal';
import { sendPushToUser } from '../lib/push';
import { QuotaExceededError, dailyLimitFor, incrementUserQuota } from '../lib/quota';
import { getApiKeys } from '../lib/secrets';
import { isUlid } from '../lib/validate';

type AskResponse = {
  conversationId: string;
  blocks: unknown[];
  sources: unknown[];
  asOf: string;
  followUps?: string[];
  lede?: string;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.magj.dev',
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

  const claims = event.requestContext.authorizer?.jwt?.claims;
  const sub = claims?.sub as string | undefined;
  const email = claims?.email as string | undefined;
  if (!sub) return err('auth');
  // Admin-only gate. Non-admins are blocked at /ask regardless of any
  // grandfathered Cognito session, so closing the beta does not require
  // revoking refresh tokens.
  if (!isAdmin(email)) {
    log.warn('ask rejected — not admin', { email });
    return err('not_admin');
  }
  const requestLog = log.with({ sub });

  // NF-C-3: /ask/simplify path — re-prompts Claude to rewrite an existing
  // answer in plain language. Different body shape than /ask, so dispatch
  // before validating the question.
  const path = event.requestContext.http.path ?? event.rawPath ?? '';
  if (path.endsWith('/simplify')) {
    return await handleSimplify(event, sub, requestLog);
  }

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

  // III-6: optional idempotency key. If provided, retries return the original
  // result instead of double-charging Anthropic / double-counting the quota.
  const idemKey = event.headers?.['idempotency-key'] ?? event.headers?.['Idempotency-Key'];
  if (idemKey !== undefined && !isValidIdempotencyKey(idemKey)) return err('validation');
  if (idemKey) {
    const claim = await claimIdempotency<AskResponse>(idemKey, sub);
    if (claim.status === 'cached') {
      requestLog.info('idempotency hit', { hasResult: true });
      return ok(claim.result);
    }
    if (claim.status === 'in_flight') {
      return {
        statusCode: 425, // Too Early
        headers: { ...corsHeaders, 'Retry-After': '5' },
        body: JSON.stringify({
          code: 'in_flight',
          message: 'Pedido idêntico em processamento. Tente novamente em instantes.',
        }),
      };
    }
  }

  // III-1: per-user daily quota. Atomic, fails closed on over-limit.
  try {
    await incrementUserQuota(sub, dailyLimitFor(sub));
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      if (idemKey) await releaseIdempotency(idemKey);
      return err('quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
    }
    requestLog.error('quota increment failed', { error: e });
    if (idemKey) await releaseIdempotency(idemKey);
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
    if (idemKey) await releaseIdempotency(idemKey);
    return err(classifyError(e));
  }

  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'assistant',
    content: JSON.stringify(result.answer),
  });
  await touchConversation(sub, conversation.conversationId);

  const asOf = new Intl.DateTimeFormat('pt-BR').format(new Date());

  const responseBody: AskResponse = {
    conversationId: conversation.conversationId,
    blocks: result.answer.blocks,
    sources: result.answer.sources,
    asOf,
    followUps: result.followUps,
    ...(result.answer.lede ? { lede: result.answer.lede } : {}),
  };

  // III-6: cache the response for retries within the TTL window.
  if (idemKey) await completeIdempotency(idemKey, responseBody);

  convoLog.info('ask complete', {
    conversationId: conversation.conversationId,
    latencyMs: Date.now() - startedAt,
    blocks: result.answer.blocks.length,
    sources: result.answer.sources.length,
    idempotent: Boolean(idemKey),
  });

  // NF PWA-5 phase 2: push fan-out to the user's subscribed devices.
  // Fire-and-forget — sendPushToUser already swallows every error path.
  // Lede preferred (citizen framing) and falls back to the question so
  // the notification body always carries something legible.
  const pushBody = result.answer.lede ?? question;
  void sendPushToUser(
    sub,
    {
      title: 'Lupa Brasil',
      body: pushBody.length > 140 ? `${pushBody.slice(0, 137)}…` : pushBody,
      url: `/c/${conversation.conversationId}`,
    },
    convoLog,
  );

  return ok(responseBody);
};

// NF-C-3: /ask/simplify — rewrite an existing answer in plain language.
// Counts against the same daily quota since it triggers a real LLM call.
async function handleSimplify(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  sub: string,
  log: Logger,
): Promise<APIGatewayProxyStructuredResultV2> {
  let body: {
    blocks?: unknown;
    sources?: unknown;
    follow_ups?: unknown;
    lede?: unknown;
  };
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return err('validation');
  }
  if (!Array.isArray(body.blocks) || !Array.isArray(body.sources)) {
    return err('validation');
  }

  // III-1: same per-user daily quota as /ask.
  try {
    await incrementUserQuota(sub, dailyLimitFor(sub));
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      return err('quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
    }
    log.error('quota increment failed (simplify)', { error: e });
    return err('internal');
  }

  await bootstrap();
  const { anthropicApiKey } = await getApiKeys();

  try {
    const result = await runSimplify({
      apiKey: anthropicApiKey,
      original: {
        // biome-ignore lint/suspicious/noExplicitAny: payload re-validated by Zod inside runSimplify
        blocks: body.blocks as any,
        // biome-ignore lint/suspicious/noExplicitAny: same — Zod is the source of truth
        sources: body.sources as any,
        ...(Array.isArray(body.follow_ups) ? { follow_ups: body.follow_ups as string[] } : {}),
        ...(typeof body.lede === 'string' ? { lede: body.lede } : {}),
      },
      logger: log,
    });
    log.info('simplify ok', { blocks: result.answer.blocks.length });
    return ok({
      blocks: result.answer.blocks,
      sources: result.answer.sources,
      followUps: result.followUps,
      ...(result.answer.lede ? { lede: result.answer.lede } : {}),
    });
  } catch (e) {
    log.error('simplify failed', { error: classifyError(e) });
    return err('internal');
  }
}
