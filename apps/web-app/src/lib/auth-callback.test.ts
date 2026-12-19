import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCallbackError, isFirstLinkError, readCallbackError } from './auth-callback';

afterEach(() => vi.unstubAllGlobals());

describe('OAuth callback cleanup', () => {
  it('preserves the authorization code and state for Amplify', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: { href: 'https://app.lupabr.com/?code=abc&state=xyz' },
      history: { replaceState },
    });
    clearCallbackError();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('cleans up a reported OAuth error', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://app.lupabr.com/?error=access_denied&error_description=cancelled',
      },
      history: { replaceState },
    });
    expect(readCallbackError('?error=access_denied')?.code).toBe('access_denied');
    clearCallbackError();
    expect(replaceState).toHaveBeenCalledWith({}, '', 'https://app.lupabr.com/');
  });
});

describe('readCallbackError PreSignUp messages', () => {
  it('shows the trigger message as the PT-BR text', () => {
    const err = readCallbackError(
      '?error=invalid_request&error_description=PreSignUp+failed+with+error+J%C3%A1+existe+uma+conta+com+este+email.+Entre+com+o+Google.+',
    );
    expect(err?.ptBR).toBe('Já existe uma conta com este email. Entre com o Google.');
  });

  it('flags the first-link error for a silent retry', () => {
    const err = readCallbackError(
      '?error=invalid_request&error_description=Already+found+an+entry+for+username+google_123',
    );
    expect(isFirstLinkError(err)).toBe(true);
    expect(isFirstLinkError(readCallbackError('?error=access_denied'))).toBe(false);
  });
});
