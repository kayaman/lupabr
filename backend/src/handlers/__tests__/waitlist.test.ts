import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addToWaitlistMock, incrementIpRateMock, mockSnsSend, publishCommandSpy, RateLimitedError } =
  vi.hoisted(() => {
    class RateLimitedError extends Error {
      constructor() {
        super('Waitlist rate limit hit');
        this.name = 'RateLimitedError';
      }
    }
    return {
      addToWaitlistMock: vi.fn(),
      incrementIpRateMock: vi.fn(),
      mockSnsSend: vi.fn(),
      publishCommandSpy: vi.fn(),
      RateLimitedError,
    };
  });

vi.mock('../../lib/waitlist', () => ({
  addToWaitlist: addToWaitlistMock,
  incrementIpRate: incrementIpRateMock,
  isLikelyEmail: (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200,
  normalizeEmail: (s: string) => s.trim().toLowerCase(),
  RateLimitedError,
}));

vi.mock('@aws-sdk/client-sns', () => ({
  SNSClient: class {
    send = mockSnsSend;
  },
  PublishCommand: class {
    constructor(public input: unknown) {
      publishCommandSpy(input);
    }
  },
}));

import { handler } from '../waitlist';

const ORIGINAL_TOPIC = process.env.WAITLIST_TOPIC_ARN;

beforeEach(() => {
  addToWaitlistMock.mockReset();
  incrementIpRateMock.mockReset();
  mockSnsSend.mockReset();
  publishCommandSpy.mockClear();
  process.env.WAITLIST_TOPIC_ARN = 'arn:aws:sns:us-east-1:111:waitlist';
});

afterEach(() => {
  if (ORIGINAL_TOPIC === undefined) {
    process.env.WAITLIST_TOPIC_ARN = '';
  } else {
    process.env.WAITLIST_TOPIC_ARN = ORIGINAL_TOPIC;
  }
});

type EventOpts = {
  method?: string;
  body?: string;
  origin?: string;
  ip?: string;
  userAgent?: string;
};

function makeEvent(opts: EventOpts = {}): APIGatewayProxyEventV2 {
  return {
    requestContext: {
      requestId: 'rid',
      http: {
        method: opts.method ?? 'POST',
        sourceIp: opts.ip ?? '1.2.3.4',
        path: '/waitlist',
        protocol: 'HTTP/1.1',
        userAgent: opts.userAgent ?? '',
      },
    },
    headers: {
      ...(opts.origin ? { origin: opts.origin } : {}),
      ...(opts.userAgent ? { 'user-agent': opts.userAgent } : {}),
    },
    body: opts.body,
    // Fields not used by the handler but required by the type.
    version: '2.0',
    routeKey: 'POST /waitlist',
    rawPath: '/waitlist',
    rawQueryString: '',
    isBase64Encoded: false,
  } as unknown as APIGatewayProxyEventV2;
}

describe('POST /waitlist handler', () => {
  it('OPTIONS preflight returns 204 with CORS headers when origin is allowed', async () => {
    const res = await handler(makeEvent({ method: 'OPTIONS', origin: 'https://lupabr.magj.dev' }));
    expect(res.statusCode).toBe(204);
    expect(res.headers?.['Access-Control-Allow-Origin']).toBe('https://lupabr.magj.dev');
    expect(res.headers?.['Access-Control-Allow-Methods']).toContain('POST');
  });

  it('rejects non-POST with 405', async () => {
    const res = await handler(makeEvent({ method: 'GET' }));
    expect(res.statusCode).toBe(405);
    const body = JSON.parse(String(res.body));
    expect(body.code).toBe('method_not_allowed');
  });

  it('rejects empty body with 400 validation', async () => {
    const res = await handler(makeEvent({ body: '{}' }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(String(res.body)).code).toBe('validation');
  });

  it('rejects malformed email with 400 validation', async () => {
    const res = await handler(makeEvent({ body: JSON.stringify({ email: 'not-an-email' }) }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(String(res.body)).code).toBe('validation');
  });

  it('returns 429 when the IP rate limit is hit and never calls addToWaitlist or SNS', async () => {
    incrementIpRateMock.mockRejectedValueOnce(new RateLimitedError());
    const res = await handler(makeEvent({ body: JSON.stringify({ email: 'a@b.co' }) }));
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(String(res.body)).code).toBe('rate_limited');
    expect(addToWaitlistMock).not.toHaveBeenCalled();
    expect(mockSnsSend).not.toHaveBeenCalled();
  });

  it('publishes to SNS on first signup and returns 200', async () => {
    incrementIpRateMock.mockResolvedValueOnce({ count: 1 });
    addToWaitlistMock.mockResolvedValueOnce({ created: true });
    mockSnsSend.mockResolvedValueOnce({});

    const res = await handler(
      makeEvent({
        body: JSON.stringify({ email: 'A@B.co', name: 'Alice', role: 'Jornalista' }),
        origin: 'https://lupabr.magj.dev',
        userAgent: 'Mozilla/5.0',
      }),
    );

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(String(res.body))).toEqual({ ok: true });

    expect(addToWaitlistMock).toHaveBeenCalledTimes(1);
    const args = addToWaitlistMock.mock.calls[0]?.[0];
    expect(args.email).toBe('a@b.co');
    expect(args.name).toBe('Alice');
    expect(args.role).toBe('Jornalista');

    expect(publishCommandSpy).toHaveBeenCalledTimes(1);
    const pub = publishCommandSpy.mock.calls[0]?.[0] as {
      TopicArn: string;
      Subject: string;
      Message: string;
    };
    expect(pub.TopicArn).toBe('arn:aws:sns:us-east-1:111:waitlist');
    expect(pub.Subject).toContain('Lupa');
    expect(pub.Message).toContain('a@b.co');
    expect(pub.Message).toContain('Alice');
  });

  it('does NOT publish to SNS on duplicate but still returns 200', async () => {
    incrementIpRateMock.mockResolvedValueOnce({ count: 2 });
    addToWaitlistMock.mockResolvedValueOnce({ created: false });
    const res = await handler(makeEvent({ body: JSON.stringify({ email: 'a@b.co' }) }));
    expect(res.statusCode).toBe(200);
    expect(mockSnsSend).not.toHaveBeenCalled();
  });

  it('returns 200 even when SNS publish rejects (notification failure ≠ user failure)', async () => {
    incrementIpRateMock.mockResolvedValueOnce({ count: 1 });
    addToWaitlistMock.mockResolvedValueOnce({ created: true });
    mockSnsSend.mockRejectedValueOnce(new Error('SNS down'));
    const res = await handler(makeEvent({ body: JSON.stringify({ email: 'a@b.co' }) }));
    expect(res.statusCode).toBe(200);
  });

  it('echoes Access-Control-Allow-Origin only when the Origin is allowlisted', async () => {
    incrementIpRateMock.mockResolvedValue({ count: 1 });
    addToWaitlistMock.mockResolvedValue({ created: false });

    const allowed = await handler(
      makeEvent({ body: JSON.stringify({ email: 'a@b.co' }), origin: 'https://lupabr.magj.dev' }),
    );
    expect(allowed.headers?.['Access-Control-Allow-Origin']).toBe('https://lupabr.magj.dev');

    const evil = await handler(
      makeEvent({ body: JSON.stringify({ email: 'a@b.co' }), origin: 'https://evil.example' }),
    );
    expect(evil.headers?.['Access-Control-Allow-Origin']).toBeUndefined();
    expect(evil.headers?.Vary).toBeUndefined();
  });

  it('truncates long name and role before passing them to addToWaitlist', async () => {
    incrementIpRateMock.mockResolvedValueOnce({ count: 1 });
    addToWaitlistMock.mockResolvedValueOnce({ created: true });
    mockSnsSend.mockResolvedValueOnce({});

    const longName = 'n'.repeat(500);
    const longRole = 'r'.repeat(500);
    await handler(
      makeEvent({
        body: JSON.stringify({ email: 'a@b.co', name: longName, role: longRole }),
      }),
    );

    const args = addToWaitlistMock.mock.calls[0]?.[0];
    expect(args.name.length).toBe(100); // MAX_NAME_LEN
    expect(args.role.length).toBe(50); // MAX_ROLE_LEN
  });
});
