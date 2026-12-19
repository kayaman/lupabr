/**
 * III-3: PT-BR user-facing error catalog.
 *
 * Backend handlers should return one of these structured shapes for every
 * non-2xx response. Implementation details (stack traces, library internals,
 * upstream errors) stay in the structured logger and never leak to the client.
 */

export type ErrorCode =
  | 'validation'
  | 'auth'
  | 'forbidden'
  | 'not_found'
  | 'quota'
  | 'method_not_allowed'
  | 'model_unavailable'
  | 'data_unavailable'
  | 'not_admin'
  | 'rate_limited'
  | 'feature_unavailable'
  | 'gone'
  | 'share_quota'
  | 'internal';

type Catalog = Record<ErrorCode, { httpStatus: number; message: string }>;

const CATALOG: Catalog = {
  validation: {
    httpStatus: 400,
    message: 'Dados inválidos. Verifique o que enviou e tente novamente.',
  },
  auth: {
    httpStatus: 401,
    message: 'Sessão expirada. Faça login novamente para continuar.',
  },
  forbidden: {
    httpStatus: 403,
    message: 'Você não tem permissão para acessar este recurso.',
  },
  not_found: {
    httpStatus: 404,
    message: 'Não encontrado.',
  },
  quota: {
    httpStatus: 429,
    message:
      'Você usou todo o seu limite de uso de hoje. Ele renova à meia-noite (horário de Brasília). Para acesso ampliado, entre em contato.',
  },
  method_not_allowed: {
    httpStatus: 405,
    message: 'Método não permitido.',
  },
  model_unavailable: {
    httpStatus: 502,
    message: 'O assistente está momentaneamente indisponível. Tente novamente em instantes.',
  },
  data_unavailable: {
    httpStatus: 502,
    message: 'O Portal da Transparência não respondeu a tempo. Tente novamente em instantes.',
  },
  not_admin: {
    httpStatus: 403,
    message:
      'Lupa está em beta privado. Entre na lista de espera em lupabr.magj.dev para ser notificado quando abrir.',
  },
  rate_limited: {
    httpStatus: 429,
    message: 'Muitas tentativas. Tente novamente mais tarde.',
  },
  feature_unavailable: {
    httpStatus: 503,
    message: 'Recurso indisponível no momento.',
  },
  gone: {
    httpStatus: 410,
    message: 'Este link expirou ou foi revogado.',
  },
  share_quota: {
    httpStatus: 429,
    message:
      'Você atingiu o limite diário de links públicos. Tente novamente amanhã ou revogue um link existente.',
  },
  internal: {
    httpStatus: 500,
    message: 'Algo deu errado do nosso lado. Já registramos o erro. Tente novamente em instantes.',
  },
};

export function userFacingError(
  code: ErrorCode,
  extra?: { headers?: Record<string, string> },
): {
  statusCode: number;
  headers?: Record<string, string>;
  body: { code: ErrorCode; message: string };
} {
  const entry = CATALOG[code];
  return {
    statusCode: entry.httpStatus,
    ...(extra?.headers ? { headers: extra.headers } : {}),
    body: { code, message: entry.message },
  };
}

/**
 * Map common upstream/library errors to a user-facing code.
 * Falls back to `internal` so we never leak.
 */
export function classifyError(e: unknown): ErrorCode {
  if (!(e instanceof Error)) return 'internal';
  const m = e.message;
  // Portal errors first: a Portal 429 must not be reported as a model outage.
  if (e.name === 'PortalHttpError' || e.name === 'PortalShapeError') return 'data_unavailable';
  // Bedrock: access/billing problems (e.g. INVALID_PAYMENT_INSTRUMENT),
  // throttling and model outages are all "the assistant is unavailable".
  if (
    [
      'AccessDeniedException',
      'ThrottlingException',
      'ServiceUnavailableException',
      'ModelTimeoutException',
      'ModelNotReadyException',
      'ServiceQuotaExceededException',
      'TimeoutError',
    ].includes(e.name) ||
    m.includes('Model access is denied')
  ) {
    return 'model_unavailable';
  }
  if (m.includes('rate limit') || m.includes('429')) return 'model_unavailable';
  if (m.includes('overloaded') || m.includes('Too many requests')) return 'model_unavailable';
  const status = (e as Error & { status?: number }).status;
  if (status === 429 || status === 503 || status === 529) return 'model_unavailable';
  if (m.includes('Portal') || m.includes('portaldatransparencia')) return 'data_unavailable';
  if (m.startsWith('Hit MAX_TOOL_ROUNDS')) return 'model_unavailable';
  return 'internal';
}
