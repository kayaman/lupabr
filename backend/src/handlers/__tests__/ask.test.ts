import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  lambdaSend: vi.fn(),
  claim: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
  release: vi.fn(),
  readJob: vi.fn(),
  incrementQuota: vi.fn(),
  refundQuota: vi.fn(),
  runChat: vi.fn(),
  appendMessage: vi.fn(),
}));

vi.mock('@aws-sdk/client-lambda', () => ({
  LambdaClient: class {
    send = m.lambdaSend;
  },
  InvokeCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock('../../lib/idempotency', () => ({
  isValidIdempotencyKey: (k: unknown) => typeof k === 'string' && k.length >= 16,
  claimIdempotency: m.claim,
  completeIdempotency: m.complete,
  failIdempotency: m.fail,
  releaseIdempotency: m.release,
  readJob: m.readJob,
}));
vi.mock('../../lib/quota', () => ({
  QuotaExceededError: class QuotaExceededError extends Error {
    retryAfterSeconds = 60;
  },
  dailyLimitFor: () => 5,
  incrementUserQuota: m.incrementQuota,
  refundUserQuota: m.refundQuota,
}));
vi.mock('../../lib/claude', () => ({
  runChat: m.runChat,
  runSimplify: vi.fn(),
  buildHistoryFromStored: () => [],
}));
vi.mock('../../lib/ddb', () => ({
  getConversation: vi.fn(async () => null),
  createConversation: vi.fn(async () => ({ conversationId: 'C1' })),
  listMessages: vi.fn(async () => ({ items: [] })),
  appendMessage: m.appendMessage,
  touchConversation: vi.fn(),
}));
vi.mock('../../lib/push', () => ({ sendPushToUser: vi.fn() }));
vi.mock('../../lib/admin', () => ({ isAdmin: () => true }));

import { handler } from '../ask';

const KEY = 'key-0123456789abcdef';

function httpEvent(method: string, opts: { body?: unknown; key?: string } = {}) {
  return {
    requestContext: {
      requestId: 'rid',
      http: { method, path: opts.key ? `/ask/${opts.key}` : '/ask' },
      authorizer: { jwt: { claims: { sub: 'u1', email: 'a@b.c' } } },
    },
    headers: { 'idempotency-key': KEY },
    ...(opts.key ? { pathParameters: { key: opts.key } } : {}),
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    // biome-ignore lint/suspicious/noExplicitAny: minimal API Gateway event
  } as any;
}

const job = {
  kind: 'ask-job',
  key: KEY,
  sub: 'u1',
  question: 'Quanto?',
  requestId: 'rid',
} as const;

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.claim.mockResolvedValue({ status: 'fresh', userSub: 'u1' });
  m.incrementQuota.mockResolvedValue({ count: 1 });
  m.lambdaSend.mockResolvedValue({});
  m.release.mockResolvedValue(undefined);
  m.fail.mockResolvedValue(undefined);
  m.complete.mockResolvedValue(undefined);
});

describe('POST /ask', () => {
  it('charges quota, starts an async job and returns 202 with the job id', async () => {
    const res = await handler(httpEvent('POST', { body: { question: 'Quanto?' } }));
    expect(res?.statusCode).toBe(202);
    expect(JSON.parse(res?.body as string)).toEqual({ jobId: KEY, status: 'pending' });
    expect(m.incrementQuota).toHaveBeenCalledOnce();
    const invoke = m.lambdaSend.mock.calls[0]?.[0].input;
    expect(invoke.InvocationType).toBe('Event');
    expect(JSON.parse(new TextDecoder().decode(invoke.Payload))).toMatchObject(job);
  });

  it('returns the cached answer for a completed key without charging', async () => {
    m.claim.mockResolvedValue({ status: 'cached', result: { conversationId: 'C1' } });
    const res = await handler(httpEvent('POST', { body: { question: 'Quanto?' } }));
    expect(res?.statusCode).toBe(200);
    expect(m.incrementQuota).not.toHaveBeenCalled();
  });

  it('refunds quota and releases the key if the job cannot start', async () => {
    m.lambdaSend.mockRejectedValue(new Error('throttled'));
    const res = await handler(httpEvent('POST', { body: { question: 'Quanto?' } }));
    expect(res?.statusCode).toBe(500);
    expect(m.release).toHaveBeenCalledWith(KEY, 'u1');
    expect(m.refundQuota).toHaveBeenCalledWith('u1');
  });
});

describe('ask job', () => {
  it('stores the answer on the job row and saves both turns', async () => {
    m.runChat.mockResolvedValue({ answer: { blocks: [], sources: [] }, followUps: [] });
    await handler(job);
    expect(m.complete).toHaveBeenCalledWith(KEY, expect.objectContaining({ conversationId: 'C1' }));
    expect(m.appendMessage).toHaveBeenCalledTimes(2);
    expect(m.fail).not.toHaveBeenCalled();
  });

  it('records a failure with its code, refunds, and saves no turns', async () => {
    m.runChat.mockRejectedValue(Object.assign(new Error('x'), { name: 'PortalHttpError' }));
    await expect(handler(job)).resolves.toBeUndefined(); // never throws: no async retry
    expect(m.fail).toHaveBeenCalledWith(KEY, 'data_unavailable');
    expect(m.refundQuota).toHaveBeenCalledWith('u1');
    expect(m.appendMessage).not.toHaveBeenCalled();
  });
});

describe('GET /ask/{key}', () => {
  it('maps job states to responses', async () => {
    m.readJob.mockResolvedValueOnce({ status: 'pending' });
    expect((await handler(httpEvent('GET', { key: KEY })))?.statusCode).toBe(202);

    m.readJob.mockResolvedValueOnce({ status: 'done', result: { conversationId: 'C1' } });
    const done = await handler(httpEvent('GET', { key: KEY }));
    expect(JSON.parse(done?.body as string)).toEqual({ conversationId: 'C1' });

    m.readJob.mockResolvedValueOnce({ status: 'failed', errorCode: 'data_unavailable' });
    const failed = JSON.parse((await handler(httpEvent('GET', { key: KEY })))?.body as string);
    expect(failed).toMatchObject({ status: 'failed', code: 'data_unavailable' });

    m.readJob.mockResolvedValueOnce({ status: 'not_found' });
    expect((await handler(httpEvent('GET', { key: KEY })))?.statusCode).toBe(404);
  });
});
