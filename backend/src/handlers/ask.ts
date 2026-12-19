import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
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
  type JobState,
  claimIdempotency,
  completeIdempotency,
  failIdempotency,
  isValidIdempotencyKey,
  readJob,
  releaseIdempotency,
} from '../lib/idempotency';
import { Logger } from '../lib/log';
import { sendPushToUser } from '../lib/push';
import {
  QuotaExceededError,
  type UsageSnapshot,
  assertWithinBudget,
  getUsage,
  recordUsage,
} from '../lib/quota';
import { isUlid } from '../lib/validate';

type AskResponse = {
  conversationId: string;
  blocks: unknown[];
  sources: unknown[];
  asOf: string;
  followUps?: string[];
  lede?: string;
  /** The user's daily budget right after this answer (for the usage meter). */
  usage?: UsageSnapshot;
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

/**
 * Payload of the async self-invocation that runs the job. API Gateway can't
 * hold a request past 30s, but a multi-tool answer can take longer, so
 * POST /ask returns 202 and this invocation (90s timeout) does the work.
 */
type AskJobEvent = {
  kind: 'ask-job';
  key: string;
  sub: string;
  question: string;
  conversationIdIn?: string;
  requestId: string;
};

function isAskJob(e: unknown): e is AskJobEvent {
  return typeof e === 'object' && e !== null && (e as { kind?: unknown }).kind === 'ask-job';
}

const lambda = new LambdaClient({});

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer | AskJobEvent,
): Promise<APIGatewayProxyStructuredResultV2 | undefined> => {
  if (isAskJob(event)) {
    await runAskJob(event);
    return undefined;
  }

  const requestId = event.requestContext.requestId;
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path ?? event.rawPath ?? '';
  const log = new Logger({ requestId, route: `${method} /ask` });

  if (method === 'OPTIONS') {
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
  if (path.endsWith('/simplify')) {
    return await handleSimplify(event, sub, requestLog);
  }

  // GET /usage: today's budget, for the usage meter.
  if (method === 'GET' && path.endsWith('/usage')) {
    return ok(await getUsage(sub));
  }

  // GET /ask/{key}: poll the job started by POST /ask.
  if (method === 'GET') {
    const key = event.pathParameters?.key;
    if (!isValidIdempotencyKey(key)) return err('validation');
    return jobResponse(await readJob<AskResponse>(key, sub), key);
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

  // III-6: the idempotency key is also the job id. Clients should send one so
  // a retry returns the original job; if they don't, mint one.
  const sentKey = event.headers?.['idempotency-key'] ?? event.headers?.['Idempotency-Key'];
  if (sentKey !== undefined && !isValidIdempotencyKey(sentKey)) return err('validation');
  const key = sentKey ?? randomUUID();

  const claim = await claimIdempotency<AskResponse>(key, sub);
  if (claim.status === 'cached') {
    requestLog.info('idempotency hit', { hasResult: true });
    return ok(claim.result);
  }
  if (claim.status === 'in_flight') return accepted(key);

  // III-1: per-user daily token budget. Checked up front; the job records
  // what the answer actually cost once it finishes.
  try {
    await assertWithinBudget(sub);
  } catch (e) {
    await releaseIdempotency(key, sub);
    if (e instanceof QuotaExceededError) {
      return err('quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
    }
    requestLog.error('budget check failed', { error: e });
    return err('internal');
  }

  // Claimed: start the job. If it can't start, release the key.
  const job: AskJobEvent = {
    kind: 'ask-job',
    key,
    sub,
    question,
    requestId,
    ...(conversationIdIn ? { conversationIdIn } : {}),
  };
  try {
    await lambda.send(
      new InvokeCommand({
        FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
        InvocationType: 'Event',
        Payload: new TextEncoder().encode(JSON.stringify(job)),
      }),
    );
  } catch (e) {
    requestLog.error('ask job invoke failed', { error: e });
    await releaseIdempotency(key, sub).catch(() => {});
    return err('internal');
  }
  requestLog.info('ask job started', { key });
  return accepted(key);
};

function accepted(key: string): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: 202,
    headers: { ...corsHeaders, 'Retry-After': '2' },
    body: JSON.stringify({ jobId: key, status: 'pending' }),
  };
}

function jobResponse(state: JobState<AskResponse>, key: string): APIGatewayProxyStructuredResultV2 {
  switch (state.status) {
    case 'done':
      return ok(state.result);
    case 'pending':
      return accepted(key);
    case 'not_found':
      return err('not_found');
    case 'failed': {
      const e = userFacingError(state.errorCode as ErrorCode);
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ jobId: key, status: 'failed', ...e.body }),
      };
    }
  }
}

/**
 * The async half of /ask. Every outcome is written to the job row; nothing
 * is thrown, because Lambda would retry a failed async invocation.
 */
async function runAskJob(job: AskJobEvent): Promise<void> {
  const startedAt = Date.now();
  const log = new Logger({ requestId: job.requestId, route: 'ask-job' }).with({ sub: job.sub });
  try {
    await answerQuestion({
      sub: job.sub,
      question: job.question,
      conversationIdIn: job.conversationIdIn,
      requestLog: log,
      startedAt,
      onAnswer: (r) => completeIdempotency(job.key, r),
    });
  } catch (e) {
    const code = classifyError(e);
    log.error('ask job failed', { code, error: e });
    await failIdempotency(job.key, code).catch((f) =>
      log.error('failed to record job failure', { error: f }),
    );
  }
}

async function answerQuestion(args: {
  sub: string;
  question: string;
  conversationIdIn: string | undefined;
  requestLog: Logger;
  startedAt: number;
  onAnswer: (r: AskResponse) => Promise<void>;
}): Promise<AskResponse> {
  const { sub, question, conversationIdIn, requestLog, startedAt } = args;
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

  const result = await runChat({ history, question, logger: convoLog });

  // Persist the user turn only once we have an answer, so a failed run never
  // leaves two consecutive user messages in the history.
  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'user',
    content: question,
  });
  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'assistant',
    content: JSON.stringify(result.answer),
  });
  await touchConversation(sub, conversation.conversationId);

  const asOf = new Intl.DateTimeFormat('pt-BR').format(new Date());
  const usage = await recordUsage(sub, result.usage);

  const responseBody: AskResponse = {
    conversationId: conversation.conversationId,
    blocks: result.answer.blocks,
    sources: result.answer.sources,
    asOf,
    followUps: result.followUps,
    ...(result.answer.lede ? { lede: result.answer.lede } : {}),
    usage,
  };

  // Publish the result to pollers (and to retries within the TTL window)
  // before the slower push fan-out.
  await args.onAnswer(responseBody);

  convoLog.info('ask complete', {
    conversationId: conversation.conversationId,
    latencyMs: Date.now() - startedAt,
    blocks: result.answer.blocks.length,
    sources: result.answer.sources.length,
  });

  // NF PWA-5 phase 2: push fan-out to the user's subscribed devices.
  // Fire-and-forget — sendPushToUser already swallows every error path.
  // Lede preferred (citizen framing) and falls back to the question so
  // the notification body always carries something legible.
  // Awaited: once the handler returns, Lambda freezes the container and an
  // un-awaited send may never leave. sendPushToUser swallows its own errors.
  const pushBody = result.answer.lede ?? question;
  await sendPushToUser(
    sub,
    {
      title: 'Lupa Brasil',
      body: pushBody.length > 140 ? `${pushBody.slice(0, 137)}…` : pushBody,
      url: `/c/${conversation.conversationId}`,
    },
    convoLog,
  );

  return responseBody;
}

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

  // III-1: same per-user daily token budget as /ask.
  try {
    await assertWithinBudget(sub);
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      return err('quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
    }
    log.error('budget check failed (simplify)', { error: e });
    return err('internal');
  }

  try {
    const result = await runSimplify({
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
    const usage = await recordUsage(sub, result.usage);
    log.info('simplify ok', { blocks: result.answer.blocks.length });
    return ok({
      blocks: result.answer.blocks,
      sources: result.answer.sources,
      followUps: result.followUps,
      ...(result.answer.lede ? { lede: result.answer.lede } : {}),
      usage,
    });
  } catch (e) {
    log.error('simplify failed', { code: classifyError(e), error: e });
    return err('internal');
  }
}
