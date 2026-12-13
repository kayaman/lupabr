import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { type ErrorCode, userFacingError } from '../lib/errors';
import { Logger } from '../lib/log';
import {
  RateLimitedError,
  addToWaitlist,
  incrementIpRate,
  isLikelyEmail,
  normalizeEmail,
} from '../lib/waitlist';

const ALLOWED_ORIGINS = new Set([
  'https://lupabr.magj.dev',
  'https://app.lupabr.magj.dev',
  'http://localhost:5173',
  'http://localhost:5174',
]);

function corsHeadersFor(origin: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers.Vary = 'Origin';
  }
  return headers;
}

const RATE_LIMIT_PER_IP_PER_DAY = 10;
const MAX_NAME_LEN = 100;
const MAX_ROLE_LEN = 50;
const MAX_UA_LEN = 200;

const sns = new SNSClient({});

function ok(headers: Record<string, string>): APIGatewayProxyStructuredResultV2 {
  return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
}

function fail(code: ErrorCode, headers: Record<string, string>): APIGatewayProxyStructuredResultV2 {
  const e = userFacingError(code);
  return { statusCode: e.statusCode, headers, body: JSON.stringify(e.body) };
}

export const handler = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const log = new Logger({ requestId: event.requestContext.requestId, route: 'POST /waitlist' });
  const origin = event.headers?.origin ?? event.headers?.Origin;
  const headers = corsHeadersFor(origin);

  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  if (event.requestContext.http.method !== 'POST') {
    return fail('method_not_allowed', headers);
  }

  let body: { email?: unknown; name?: unknown; role?: unknown };
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return fail('validation', headers);
  }

  const rawEmail = typeof body.email === 'string' ? body.email : '';
  const email = normalizeEmail(rawEmail);
  if (!isLikelyEmail(email)) {
    return fail('validation', headers);
  }

  const name =
    typeof body.name === 'string' && body.name.trim().length > 0
      ? body.name.trim().slice(0, MAX_NAME_LEN)
      : undefined;
  const role =
    typeof body.role === 'string' && body.role.trim().length > 0
      ? body.role.trim().slice(0, MAX_ROLE_LEN)
      : undefined;

  const ip = event.requestContext.http.sourceIp ?? 'unknown';
  const userAgent =
    typeof event.headers?.['user-agent'] === 'string'
      ? event.headers['user-agent'].slice(0, MAX_UA_LEN)
      : undefined;

  try {
    await incrementIpRate(ip, RATE_LIMIT_PER_IP_PER_DAY);
  } catch (e) {
    if (e instanceof RateLimitedError) {
      log.warn('waitlist rate limited', { ip });
      return fail('rate_limited', headers);
    }
    log.error('rate limit increment failed', { error: e });
    return fail('internal', headers);
  }

  let result: { created: boolean };
  try {
    result = await addToWaitlist({
      email,
      ...(name ? { name } : {}),
      ...(role ? { role } : {}),
      ip,
      ...(userAgent ? { userAgent } : {}),
    });
  } catch (e) {
    log.error('waitlist insert failed', { error: e });
    return fail('internal', headers);
  }

  if (result.created) {
    const topic = process.env.WAITLIST_TOPIC_ARN;
    if (topic) {
      const lines = [
        `Email: ${email}`,
        ...(name ? [`Nome: ${name}`] : []),
        ...(role ? [`Perfil: ${role}`] : []),
        `Em: ${new Date().toISOString()}`,
        `IP: ${ip}`,
        ...(userAgent ? [`User-Agent: ${userAgent}`] : []),
      ];
      try {
        await sns.send(
          new PublishCommand({
            TopicArn: topic,
            Subject: '[Lupa] Nova inscrição na lista de espera',
            Message: lines.join('\n'),
          }),
        );
      } catch (e) {
        // Don't fail the user request because the notification couldn't go
        // out — the row is already persisted.
        log.error('waitlist sns publish failed', { error: e });
      }
    } else {
      log.warn('waitlist sns topic not configured');
    }
    log.info('waitlist signup', { email, hasName: Boolean(name), hasRole: Boolean(role) });
  } else {
    log.info('waitlist duplicate', { email });
  }

  return ok(headers);
};
