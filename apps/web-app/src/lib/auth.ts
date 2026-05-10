import { Amplify } from 'aws-amplify';
import {
  confirmUserAttribute,
  fetchAuthSession,
  getCurrentUser,
  sendUserAttributeVerificationCode,
  signInWithRedirect,
  signOut,
} from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';

const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID ?? '';
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID ?? '';
const domain = import.meta.env.VITE_COGNITO_DOMAIN ?? '';
const redirectSignIn = import.meta.env.VITE_AUTH_REDIRECT_SIGN_IN ?? window.location.origin;
const redirectSignOut = import.meta.env.VITE_AUTH_REDIRECT_SIGN_OUT ?? window.location.origin;

if (userPoolId && clientId && domain) {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId,
        userPoolClientId: clientId,
        loginWith: {
          oauth: {
            domain,
            scopes: ['openid', 'email', 'profile'],
            redirectSignIn: [redirectSignIn],
            redirectSignOut: [redirectSignOut],
            responseType: 'code',
          },
        },
      },
    },
  });
}

export async function getIdToken(): Promise<string | null> {
  try {
    const session = await fetchAuthSession();
    return session.tokens?.idToken?.toString() ?? null;
  } catch {
    return null;
  }
}

/**
 * Closed-beta: read `phone_number_verified` claim from the ID token.
 * Returns null if no session.
 */
export async function getPhoneVerified(
  opts: { forceRefresh?: boolean } = {},
): Promise<boolean | null> {
  try {
    const session = await fetchAuthSession({ forceRefresh: opts.forceRefresh ?? false });
    const claims = session.tokens?.idToken?.payload;
    if (!claims) return null;
    const v = claims.phone_number_verified;
    return v === true || v === 'true';
  } catch {
    return null;
  }
}

export async function requestPhoneVerificationCode(): Promise<void> {
  await sendUserAttributeVerificationCode({ userAttributeKey: 'phone_number' });
}

export async function submitPhoneVerificationCode(code: string): Promise<void> {
  await confirmUserAttribute({ userAttributeKey: 'phone_number', confirmationCode: code });
}

export async function getCurrentUserOrNull() {
  try {
    return await getCurrentUser();
  } catch {
    return null;
  }
}

/**
 * Read the `email` claim from the current ID token. Used by the App shell
 * to decide whether to show the chat UI or the "logged in but not admin"
 * waitlist variant.
 */
export async function getCurrentEmail(): Promise<string | null> {
  try {
    const session = await fetchAuthSession();
    const claims = session.tokens?.idToken?.payload;
    const e = claims?.email;
    return typeof e === 'string' ? e : null;
  } catch {
    return null;
  }
}

export async function login() {
  await signInWithRedirect();
}

export async function logout() {
  await signOut();
}

export type AuthEvent =
  | 'signedIn'
  | 'signedOut'
  | 'signInWithRedirect'
  | 'signInWithRedirect_failure'
  | 'tokenRefresh'
  | 'tokenRefresh_failure'
  | 'customOAuthState';

export function onAuthEvent(handler: (event: AuthEvent) => void): () => void {
  return Hub.listen('auth', ({ payload }) => handler(payload.event as AuthEvent));
}
