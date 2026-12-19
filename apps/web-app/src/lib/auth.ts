import 'aws-amplify/auth/enable-oauth-listener';
import { Amplify } from 'aws-amplify';
import { fetchAuthSession, getCurrentUser, signInWithRedirect, signOut } from 'aws-amplify/auth';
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

/** True when the deploy built the SPA with the Google IdP configured. */
export const GOOGLE_SIGNIN_ENABLED = import.meta.env.VITE_GOOGLE_SIGNIN === 'true';

export async function login() {
  await signInWithRedirect();
}

/** Skip the Cognito page and go straight to Google's account chooser. */
export async function loginWithGoogle() {
  await signInWithRedirect({ provider: 'Google' });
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
