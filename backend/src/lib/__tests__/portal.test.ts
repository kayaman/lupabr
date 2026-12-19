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

import {
  PortalHttpError,
  getEmendas,
  getPep,
  parseBrMoney,
  retryDelayMs,
  searchOrgaos,
} from '../portal';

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
    fetchMock.mockResolvedValueOnce(json(200, [{ nome: 'X' }]));
    const res = await getPep({ nome: 'x' });
    expect(res[0]?.nome).toBe('X');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['chave-api-dados']).toBe('key-1');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('on 401, invalidates the cached key and retries once with the fresh key', async () => {
    getPortalApiKey.mockResolvedValueOnce('stale').mockResolvedValueOnce('rotated');
    fetchMock
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValueOnce(json(200, [{ nome: 'X' }]));
    await getPep({ nome: 'x' });
    expect(invalidateSecretsCache).toHaveBeenCalledWith('PORTAL_TRANSPARENCIA_TOKEN');
    const second = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect((second.headers as Record<string, string>)['chave-api-dados']).toBe('rotated');
  });

  it('a second 401 is surfaced, not retried forever', async () => {
    fetchMock.mockResolvedValue(json(401, {}));
    await expect(getPep({ nome: 'x' })).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a 503 and succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(200, [{ nome: 'X' }]));
    await expect(getPep({ nome: 'x' })).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after 3 attempts on persistent 5xx', async () => {
    fetchMock.mockResolvedValue(json(500, {}));
    await expect(getPep({ nome: 'x' })).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 400', async () => {
    fetchMock.mockResolvedValue(json(400, {}));
    await expect(getPep({ nome: 'x' })).rejects.toBeInstanceOf(PortalHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a timeout surfaces as PortalHttpError', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    await expect(getPep({ nome: 'x' })).rejects.toThrow(/timed out/);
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

describe('spec-conformant parsing', () => {
  it('parses BR-formatted money strings and plain numbers', () => {
    expect(parseBrMoney('209.665.968.602,07')).toBe(209665968602.07);
    expect(parseBrMoney('0,00')).toBe(0);
    expect(parseBrMoney(113334)).toBe(113334);
    expect(parseBrMoney('')).toBeUndefined();
  });

  it('accepts a real /emendas row (string funcao, string money) and filters by author type', async () => {
    const row = (tipoAutor: string) => ({
      codigoEmenda: '202400000001',
      ano: 2024,
      tipoAutor,
      funcao: 'Saúde',
      subfuncao: 'Atenção básica',
      valorEmpenhado: '10.000,00',
      valorPago: '9.500,50',
    });
    fetchMock.mockResolvedValueOnce(json(200, [row('Deputado Federal'), row('Senador')]));
    const res = await getEmendas({ ano: 2024, tipoAutor: 'senador' });
    expect(res).toHaveLength(1);
    expect(res[0]?.valorPago).toBe(9500.5);
    expect(res[0]?.funcao).toBe('Saúde');
  });

  it('searchOrgaos tries case/accent variants and merges results', async () => {
    fetchMock.mockImplementation(async (u: URL) => {
      const d = new URL(String(u)).searchParams.get('descricao');
      return json(
        200,
        d === 'Saúde' ? [{ codigo: '36000', descricao: 'Ministério da Saúde' }] : [],
      );
    });
    const res = await searchOrgaos('saúde');
    expect(res.map((o) => o.codigo)).toEqual(['36000']);
    const tried = fetchMock.mock.calls.map((c) =>
      new URL(String(c[0])).searchParams.get('descricao'),
    );
    expect(tried).toEqual(expect.arrayContaining(['saúde', 'Saúde', 'SAUDE']));
  });
});
