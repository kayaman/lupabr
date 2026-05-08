import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { Logger } from '../lib/log';
import { topTrending } from '../lib/trending';

/**
 * NF-D-1: public, unauthenticated GET /trending.
 *
 * Returns the top 5 anonymous topic slugs for the current ISO week. Cached
 * for 5 minutes per Lambda warm container (cheap; refresh frequently enough
 * for a live signal without hammering DDB).
 */

const PUBLIC_CORS = {
  // Allow the marketing site, the web-app, and localhost for dev iteration.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=300',
};

const CACHE_TTL_MS = 5 * 60 * 1000;

let cache: { at: number; body: string } | null = null;

export const handler = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const log = new Logger({ requestId: event.requestContext.requestId, route: 'GET /trending' });

  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: PUBLIC_CORS, body: '' };
  }

  if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return { statusCode: 200, headers: PUBLIC_CORS, body: cache.body };
  }

  try {
    const items = await topTrending(5);
    const body = JSON.stringify(items);
    cache = { at: Date.now(), body };
    log.info('trending served', { count: items.length });
    return { statusCode: 200, headers: PUBLIC_CORS, body };
  } catch (e) {
    log.error('trending read failed', { error: e });
    // Public endpoint — never leak details.
    return { statusCode: 200, headers: PUBLIC_CORS, body: '[]' };
  }
};
