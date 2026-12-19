import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCallbackError, readCallbackError } from './auth-callback';

afterEach(() => vi.unstubAllGlobals());

describe('OAuth callback cleanup', () => {
  it('preserves the authorization code and state for Amplify', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: { href: 'https://app.lupabr.magj.dev/?code=abc&state=xyz' },
      history: { replaceState },
    });
    clearCallbackError();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('cleans up a reported OAuth error', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://app.lupabr.magj.dev/?error=access_denied&error_description=cancelled',
      },
      history: { replaceState },
    });
    expect(readCallbackError('?error=access_denied')?.code).toBe('access_denied');
    clearCallbackError();
    expect(replaceState).toHaveBeenCalledWith({}, '', 'https://app.lupabr.magj.dev/');
  });
});
