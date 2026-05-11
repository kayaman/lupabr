import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { getConversation, getShare, listMessages } from '../lib/ddb';
import { Logger } from '../lib/log';
import { isPlausibleShareToken } from '../lib/share';

/**
 * NF-F-4 phase 1: public, unauthenticated GET /share/{token}.
 *
 * The first unauthenticated read of conversation content in the system. Lives
 * in its own Lambda (mirroring NF-D-1 trending) so the public surface area
 * cannot reach the JWT-protected `ask` / `conversations` Lambdas. IAM is
 * narrow — read-only on the table — and the route returns 503 unless the
 * `PUBLIC_LINKS_ENABLED` feature flag is `true`, so the first deploy can
 * land dark.
 *
 * Stripping rules per spec §5/§6:
 *   - never expose the owner's userSub
 *   - never expose starred / collection / updatedAt
 *   - never expose feedback records (separate keyspace, not queried here)
 */

const PUBLIC_CORS = {
  // Same as `/trending`: shareable across origins.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json',
  // Conservative: revalidate every minute. The conversation content rarely
  // changes after mint but a revoke must propagate quickly.
  'Cache-Control': 'public, max-age=60',
};

type ErrorBody = { code: 'feature_disabled' | 'gone' | 'not_found'; message: string };
const COPY: Record<ErrorBody['code'], string> = {
  feature_disabled: 'Recurso indisponível no momento.',
  gone: 'Este link expirou ou foi revogado.',
  not_found: 'Não encontrado.',
};

function err(status: number, code: ErrorBody['code']): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: status,
    headers: PUBLIC_CORS,
    body: JSON.stringify({ code, message: COPY[code] }),
  };
}

export const handler = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const log = new Logger({
    requestId: event.requestContext.requestId,
    route: 'GET /share',
  });

  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: PUBLIC_CORS, body: '' };
  }

  if (process.env.PUBLIC_LINKS_ENABLED !== 'true') {
    return err(503, 'feature_disabled');
  }

  const token = event.pathParameters?.token ?? '';
  if (!isPlausibleShareToken(token)) return err(404, 'not_found');

  const share = await getShare(token);
  if (!share) return err(404, 'not_found');

  const nowSec = Math.floor(Date.now() / 1000);
  if (share.revokedAt || share.expiresAt <= nowSec) {
    // Spec §5: 410 distinguishes "expired/revoked" from "never existed".
    return err(410, 'gone');
  }

  const conversation = await getConversation(share.ownerSub, share.conversationId);
  if (!conversation) {
    // Conversation was deleted but cascade-revoke missed (e.g., race) —
    // treat as gone, not as orphan.
    return err(410, 'gone');
  }

  const page = await listMessages(share.conversationId, { limit: 200 });

  log.info('share served', {
    token: token.slice(0, 14), // log the non-secret prefix only
    conversationId: share.conversationId,
    messageCount: page.items.length,
  });

  return {
    statusCode: 200,
    headers: PUBLIC_CORS,
    body: JSON.stringify({
      conversation: {
        id: conversation.conversationId,
        label: conversation.label,
        // updatedAt deliberately omitted — leaks owner activity timing.
      },
      turns: page.items.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
      })),
      asOf: new Intl.DateTimeFormat('pt-BR').format(new Date(conversation.createdAt)),
      ownerLabel: 'público',
    }),
  };
};
