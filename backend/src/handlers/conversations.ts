import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { isAdmin } from '../lib/admin';
import {
  deleteConversation,
  getConversation,
  listActiveSharesByOwner,
  listConversationsByUser,
  listMessages,
  removePushSubscription,
  revokeShare,
  saveFeedback,
  savePushSubscription,
  saveShare,
  setConversationCollection,
  setConversationStar,
} from '../lib/ddb';
import { type ErrorCode, userFacingError } from '../lib/errors';
import { Logger } from '../lib/log';
import {
  ShareQuotaExceededError,
  incrementShareMintQuota,
  isPlausibleShareToken,
  looksLikeCPF,
  mintShareToken,
} from '../lib/share';
import { isUlid } from '../lib/validate';

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.magj.dev',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
  'Content-Type': 'application/json',
};

function ok(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: corsHeaders, body: JSON.stringify(body) };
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
  const email = claims?.email as string | undefined;
  if (!sub) return err('auth');
  // Admin-only beta: same gate as /ask. Defense-in-depth — non-admin
  // users can't list/read/delete old conversations or push subs even with
  // a still-valid refresh token. Admins are trusted; phone verification is
  // not enforced here since admin sign-up no longer requires a phone number.
  if (!isAdmin(email)) {
    log.warn('conversations rejected — not admin', { email });
    return err('not_admin');
  }

  const id = event.pathParameters?.id;
  // III-4: reject crafted ids at the boundary
  if (id !== undefined && !isUlid(id)) return err('validation');

  // Hoisted: a handful of routes (push, share, shares list) need to
  // path-discriminate before the id-keyed branches below.
  const path = event.requestContext.http.path ?? event.rawPath ?? '';

  // NF-F-4 phase 2: GET /shares — list the caller's active share tokens for
  // the sidebar "Compartilhados" section. Gated behind the same feature flag
  // as the rest of the public-link surface so a dark deploy keeps this
  // returning 503 too.
  if (method === 'GET' && !id && path.endsWith('/shares')) {
    if (process.env.PUBLIC_LINKS_ENABLED !== 'true') return err('feature_unavailable');
    const items = await listActiveSharesByOwner(sub);
    const appOrigin = process.env.APP_ORIGIN ?? 'https://app.lupabr.magj.dev';
    return ok(
      200,
      items.map((s) => ({
        token: s.token,
        conversationId: s.conversationId,
        conversationLabel: s.conversationLabel,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        url: `${appOrigin}/c/${s.conversationId}?t=${s.token}`,
      })),
    );
  }

  if (method === 'GET' && !id) {
    const items = await listConversationsByUser(sub);
    return ok(
      200,
      items.map((c) => ({
        id: c.conversationId,
        label: c.label,
        updatedAt: c.updatedAt,
        ...(c.starred ? { starred: true } : {}),
        ...(c.collection ? { collection: c.collection } : {}),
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

  // NF-G-1: PATCH /conversations/:id { starred?, collection? } — bucketing
  // primitives. `starred: boolean` toggles the star flag. `collection: string`
  // assigns to a named bucket; `collection: null` removes from any bucket.
  // Either or both can be present in the same request.
  if (method === 'PATCH' && id) {
    let body: { starred?: unknown; collection?: unknown };
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return err('validation');
    }
    const { starred, collection } = body;
    const hasStar = starred !== undefined;
    const hasColl = collection !== undefined;
    if (!hasStar && !hasColl) return err('validation');
    if (hasStar && typeof starred !== 'boolean') return err('validation');
    if (hasColl && collection !== null && typeof collection !== 'string') {
      return err('validation');
    }
    if (typeof collection === 'string') {
      const trimmed = collection.trim();
      if (trimmed.length === 0 || trimmed.length > 40) return err('validation');
    }

    try {
      if (hasStar) await setConversationStar(sub, id, starred as boolean);
      if (hasColl) {
        const value =
          typeof collection === 'string' && collection.trim().length > 0 ? collection.trim() : null;
        await setConversationCollection(sub, id, value);
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'ConditionalCheckFailedException') {
        return err('not_found');
      }
      throw e;
    }
    log.with({ sub }).info('conversation patched', {
      conversationId: id,
      ...(hasStar ? { starred } : {}),
      ...(hasColl ? { collection } : {}),
    });
    return ok(200, {
      id,
      ...(hasStar ? { starred: starred as boolean } : {}),
      ...(hasColl ? { collection } : {}),
    });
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

  // NF PWA-5: push subscription endpoints. The conversation Lambda is the
  // user-state surface; we keep push state alongside stars/collections/feedback.

  // GET /push/vapid-public-key — returns the application server's public key
  // (or 503 if VAPID isn't configured yet, so the frontend can hide the
  // opt-in until the backend is ready). Public key is non-secret.
  if (method === 'GET' && path.endsWith('/push/vapid-public-key')) {
    const key = process.env.VAPID_PUBLIC_KEY;
    if (!key) return err('feature_unavailable');
    return ok(200, { publicKey: key });
  }

  if (method === 'POST' && path.endsWith('/push/subscribe')) {
    let body: unknown;
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return err('validation');
    }
    const { endpoint, keys } = body as { endpoint?: unknown; keys?: unknown };
    if (typeof endpoint !== 'string' || endpoint.length < 20 || endpoint.length > 1500) {
      return err('validation');
    }
    if (!keys || typeof keys !== 'object') return err('validation');
    const k = keys as { p256dh?: unknown; auth?: unknown };
    if (typeof k.p256dh !== 'string' || typeof k.auth !== 'string') return err('validation');

    await savePushSubscription({
      userSub: sub,
      endpoint,
      keys: { p256dh: k.p256dh, auth: k.auth },
      ...(event.headers?.['user-agent'] ? { userAgent: event.headers['user-agent'] } : {}),
    });
    log.with({ sub }).info('push subscription saved');
    return ok(201, { ok: true });
  }

  if (method === 'DELETE' && path.endsWith('/push/subscribe')) {
    let body: unknown;
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return err('validation');
    }
    const { endpoint } = body as { endpoint?: unknown };
    if (typeof endpoint !== 'string') return err('validation');
    await removePushSubscription(sub, endpoint);
    log.with({ sub }).info('push subscription removed');
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  // NF-F-4 phase 1: mint a public share token for one of the user's
  // conversations. Default-disabled — flips on by setting
  // PUBLIC_LINKS_ENABLED=true on the Lambda after smoke-testing 503.
  if (method === 'POST' && id && path.includes('/share') && !path.includes('/share/')) {
    if (process.env.PUBLIC_LINKS_ENABLED !== 'true') return err('feature_unavailable');

    const conversation = await getConversation(sub, id);
    if (!conversation) return err('not_found');

    try {
      await incrementShareMintQuota(sub);
    } catch (e) {
      if (e instanceof ShareQuotaExceededError) {
        return err('share_quota', { headers: { 'Retry-After': String(e.retryAfterSeconds) } });
      }
      throw e;
    }

    const token = mintShareToken();
    const stored = await saveShare({ token, ownerSub: sub, conversationId: id });

    // Spec §10.1: telemetry-only CPF/phone scrub. Don't block the mint.
    if (looksLikeCPF(conversation.label)) {
      log.with({ sub }).warn('share.cpf_warning_logged', {
        conversationId: id,
        token: token.slice(0, 14), // non-secret prefix only
      });
    }

    log.with({ sub }).info('share minted', {
      conversationId: id,
      token: token.slice(0, 14),
      expiresAt: stored.expiresAt,
    });
    const appOrigin = process.env.APP_ORIGIN ?? 'https://app.lupabr.magj.dev';
    return ok(200, {
      token,
      url: `${appOrigin}/c/${id}?t=${token}`,
      expiresAt: stored.expiresAt,
    });
  }

  // NF-F-4 phase 1: revoke a share token. Idempotent — re-revoking returns
  // 204. 404 only when the token doesn't exist OR the caller doesn't own
  // it (deliberately conflated to avoid leaking existence).
  if (method === 'DELETE' && id && path.includes('/share/')) {
    if (process.env.PUBLIC_LINKS_ENABLED !== 'true') return err('feature_unavailable');

    const token = event.pathParameters?.token ?? '';
    if (!isPlausibleShareToken(token)) return err('not_found');

    const revoked = await revokeShare(token, sub);
    if (!revoked) return err('not_found');

    log.with({ sub }).info('share revoked', {
      conversationId: id,
      token: token.slice(0, 14),
    });
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  return err('method_not_allowed');
};
