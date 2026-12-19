import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getPortalApiKey, invalidateSecretsCache } = vi.hoisted(() => ({
  getPortalApiKey: vi.fn(),
  invalidateSecretsCache: vi.fn(),
}));
vi.mock('../secrets', () => ({
  getPortalApiKey,
  invalidateSecretsCache,
  portalSecretId: () => 'PORTAL_TRANSPARENCIA_TOKEN',
}));

import { PortalHttpError, retryDelayMs, searchOrgaos } from '../portal';

const fetchMock = vi.fn();

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  getPortalApiKey.mockReset().mockResolvedValue('key-1');
  invalidateSecretsCache.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('Portal client', () => {
  it('sends the key from the secrets cache and parses the response', async () => {
    fetchMock.mockResolvedValueOnce(json(200, [{ codigo: '36000', descricao: 'Saúde' }]));
    const res = await searchOrgaos('saude');
    expect(res[0]?.codigo).toBe('36000');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['chave-api-dados']).toBe('key-1');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('on 401, invalidates the cached key and retries once with the fresh key', async () => {
    getPortalApiKey.mockResolvedValueOnce('stale').mockResolvedValueOnce('rotated');
    fetchMock
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValueOnce(json(200, [{ codigo: '1', descricao: 'x' }]));
    await searchOrgaos('x');
    expect(invalidateSecretsCache).toHaveBeenCalledWith('PORTAL_TRANSPARENCIA_TOKEN');
    const second = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect((second.headers as Record<string, string>)['chave-api-dados']).toBe('rotated');
  });

  it('a second 401 is surfaced, not retried forever', async () => {
    fetchMock.mockResolvedValue(json(401, {}));
    await expect(searchOrgaos('x')).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a 503 and succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(200, [{ codigo: '1', descricao: 'x' }]));
    await expect(searchOrgaos('x')).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after 3 attempts on persistent 5xx', async () => {
    fetchMock.mockResolvedValue(json(500, {}));
    await expect(searchOrgaos('x')).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 400', async () => {
    fetchMock.mockResolvedValue(json(400, {}));
    await expect(searchOrgaos('x')).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a timeout surfaces as PortalHttpError', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    await expect(searchOrgaos('x')).rejects.toThrow(/timed out/);
  });
});

describe('retryDelayMs', () => {
  it('skips timeouts and client errors', () => {
    expect(retryDelayMs({ status: 'timeout' }, 1)).toBeNull();
    expect(retryDelayMs({ status: 404 }, 1)).toBeNull();
  });
  it('honours a short Retry-After, gives up on a long one', () => {
    expect(retryDelayMs({ status: 429, retryAfter: 1 }, 1)).toBe(1000);
    expect(retryDelayMs({ status: 429, retryAfter: 60 }, 1)).toBeNull();
  });
  it('backs off with jitter inside the cap', () => {
    for (let a = 1; a <= 5; a++) {
      const d = retryDelayMs({ status: 502 }, a) ?? -1;
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(2000);
    }
  });
});
