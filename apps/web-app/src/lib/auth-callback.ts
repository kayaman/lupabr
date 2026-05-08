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
  return { code, description, ptBR: PT_BR[code] };
}

/**
 * Strip OAuth callback artifacts from the URL without reloading.
 * Covers both the success path (`code` + `state`) and the error path
 * (`error` + `error_description` + `error_uri`). Idempotent — safe to call on
 * any navigation, including when no OAuth params are present.
 */
export function clearCallbackError(): void {
  const url = new URL(window.location.href);
  const had =
    url.searchParams.has('code') ||
    url.searchParams.has('state') ||
    url.searchParams.has('error') ||
    url.searchParams.has('error_description') ||
    url.searchParams.has('error_uri');
  if (!had) return;
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.searchParams.delete('error');
  url.searchParams.delete('error_description');
  url.searchParams.delete('error_uri');
  window.history.replaceState({}, '', url.toString());
}
