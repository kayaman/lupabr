/**
 * V-3: parse Cognito hosted-UI redirect-back error params, return a typed
 * payload the UI can render as a brand-spec PT-BR card.
 *
 * Cognito surfaces failures as `?error=<code>&error_description=<text>` on the
 * configured redirect_uri.
 */

export type CognitoCallbackError = {
  code: 'access_denied' | 'invalid_grant' | 'unauthorized_client' | 'server_error' | 'unknown';
  description: string;
  ptBR: string;
};

const PT_BR: Record<CognitoCallbackError['code'], string> = {
  access_denied: 'Você cancelou o login ou recusou alguma permissão necessária. Tente novamente.',
  invalid_grant: 'O código de autenticação expirou. Volte para a tela de login e comece de novo.',
  unauthorized_client:
    'Esta aplicação não está autorizada a iniciar o login. Atualize a página; se persistir, entre em contato.',
  server_error:
    'O serviço de autenticação teve um problema momentâneo. Tente novamente em instantes.',
  unknown: 'Não foi possível concluir o login. Atualize a página e tente novamente.',
};

export function readCallbackError(
  search: string = window.location.search,
): CognitoCallbackError | null {
  const params = new URLSearchParams(search);
  const error = params.get('error');
  if (!error) return null;
  const description = params.get('error_description') ?? '';
  const known = ['access_denied', 'invalid_grant', 'unauthorized_client', 'server_error'] as const;
  const code: CognitoCallbackError['code'] = (known as readonly string[]).includes(error)
    ? (error as (typeof known)[number])
    : 'unknown';
  // Our PreSignUp trigger's messages are already PT-BR and user-facing
  // (closed beta, email held by a Google account): show them as-is.
  const trigger = PRESIGNUP_PREFIX.exec(description);
  const ptBR = trigger?.[1]?.trim().replace(/\.?\s*$/, '.') || PT_BR[code];
  return { code, description, ptBR };
}

const PRESIGNUP_PREFIX = /^PreSignUp failed with error (.+)$/s;

/**
 * When the PreSignUp trigger links a first Google sign-in to an existing
 * local user, Cognito can fail that one redirect with "Already found an
 * entry for username"; the next attempt signs in to the linked profile.
 * (Observed Cognito behaviour, not documented: hence a single retry.)
 */
export function isFirstLinkError(err: CognitoCallbackError | null): boolean {
  return !!err && /already found an entry for username/i.test(err.description);
}

/**
 * Clear error parameters after displaying an OAuth failure. Leave successful
 * code and state parameters for Amplify to consume during token exchange.
 */
export function clearCallbackError(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('error')) return;
  for (const key of ['error', 'error_description', 'error_uri']) {
    url.searchParams.delete(key);
  }
  window.history.replaceState({}, '', url.toString());
}
