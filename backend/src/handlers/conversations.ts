import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import {
  deleteConversation,
  getConversation,
  listConversationsByUser,
  listMessages,
  saveFeedback,
  setConversationStar,
} from '../lib/ddb';
import { type ErrorCode, userFacingError } from '../lib/errors';
import { Logger } from '../lib/log';
import { isUlid } from '../lib/validate';

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.com',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
  'Content-Type': 'application/json',
};

function ok(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: corsHeaders, body: JSON.stringify(body) };
}

function err(code: ErrorCode): APIGatewayProxyStructuredResultV2 {
  const e = userFacingError(code);
  return { statusCode: e.statusCode, headers: corsHeaders, body: JSON.stringify(e.body) };
}

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const requestId = event.requestContext.requestId;
  const method = event.requestContext.http.method;
  const log = new Logger({ requestId, route: `${method} /conversations` });

  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  const claims = event.requestContext.authorizer?.jwt?.claims;
  const sub = claims?.sub as string | undefined;
  if (!sub) return err('auth');
  if (claims?.phone_number_verified !== 'true' && claims?.phone_number_verified !== true) {
    return err('phone_not_verified');
  }

  const id = event.pathParameters?.id;
  // III-4: reject crafted ids at the boundary
  if (id !== undefined && !isUlid(id)) return err('validation');

  if (method === 'GET' && !id) {
    const items = await listConversationsByUser(sub);
    return ok(
      200,
      items.map((c) => ({
        id: c.conversationId,
        label: c.label,
        updatedAt: c.updatedAt,
        ...(c.starred ? { starred: true } : {}),
      })),
    );
  }

  if (method === 'GET' && id) {
    const conversation = await getConversation(sub, id);
    if (!conversation) return err('not_found');
    const cursor = event.queryStringParameters?.cursor ?? undefined;
    const limitRaw = event.queryStringParameters?.limit;
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
    const page = await listMessages(id, {
      ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      ...(cursor ? { cursor } : {}),
    });
    log.with({ sub }).info('conversation read', {
      conversationId: id,
      messageCount: page.items.length,
      hasMore: page.cursor !== null,
    });
    return ok(200, {
      id: conversation.conversationId,
      label: conversation.label,
      updatedAt: conversation.updatedAt,
      messages: page.items.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
      })),
      cursor: page.cursor,
    });
  }

  if (method === 'DELETE' && id) {
    const conversation = await getConversation(sub, id);
    if (!conversation) return err('not_found');
    await deleteConversation(sub, id);
    log.with({ sub }).info('conversation deleted', { conversationId: id });
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  // NF-G-1: PATCH /conversations/:id { starred: boolean } — toggle star.
  if (method === 'PATCH' && id) {
    let body: unknown;
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return err('validation');
    }
    const starred = (body as { starred?: unknown }).starred;
    if (typeof starred !== 'boolean') return err('validation');

    try {
      await setConversationStar(sub, id, starred);
    } catch (e) {
      if (e instanceof Error && e.name === 'ConditionalCheckFailedException') {
        return err('not_found');
      }
      throw e;
    }
    log.with({ sub }).info('conversation star toggled', { conversationId: id, starred });
    return ok(200, { id, starred });
  }

  // NF-F-2: POST /conversations/:id/feedback { turnIndex: number, kind: 'up'|'down'|null }
  // Persists thumbs feedback per assistant turn. Idempotent — overwrites on re-submit.
  const feedbackPath =
    event.requestContext.http.path?.endsWith('/feedback') || event.rawPath?.endsWith('/feedback');
  if (method === 'POST' && id && feedbackPath) {
    let body: unknown;
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return err('validation');
    }
    const { turnIndex, kind } = body as { turnIndex?: unknown; kind?: unknown };
    if (typeof turnIndex !== 'number' || !Number.isInteger(turnIndex) || turnIndex < 0) {
      return err('validation');
    }
    if (kind !== 'up' && kind !== 'down' && kind !== null) {
      return err('validation');
    }

    const conversation = await getConversation(sub, id);
    if (!conversation) return err('not_found');

    await saveFeedback({ userSub: sub, conversationId: id, turnIndex, kind });
    log.with({ sub }).info('feedback saved', { conversationId: id, turnIndex, kind });
    return ok(200, { id, turnIndex, kind });
  }

  return err('method_not_allowed');
};
