import {
  associateWebAuthnCredential,
  deleteWebAuthnCredential,
  listWebAuthnCredentials,
} from 'aws-amplify/auth';

/**
 * NF PWA-6 phase 2: thin wrappers around Amplify's WebAuthn helpers.
 *
 * The platform exposes three operations the user-facing UI cares about:
 *   - list    → show which devices already have a passkey for this account
 *   - add     → register a new one for the current device
 *   - delete  → revoke one by credentialId
 *
 * Sign-in is intentionally NOT in this module — Cognito Hosted UI handles
 * the WEB_AUTHN factor automatically once phase 1's user-pool policy is
 * deployed (`allowed_first_auth_factors = ["WEB_AUTHN", "PASSWORD"]`), so
 * there is nothing to wire on the SPA side beyond the avatar redirect we
 * already do via `signInWithRedirect()`.
 */

export type PasskeyEntry = {
  credentialId: string;
  /** Browser-/OS-provided label, often the device name ("MacBook Pro · Touch ID"). */
  name: string;
  /** ISO date for sorting / display. */
  createdAt: string;
  /** "platform" (Touch ID, Windows Hello, ...) or "cross-platform" (USB key). */
  attachment?: string;
};

/**
 * True when the browser exposes the WebAuthn API at all. Older Android
 * Chromium, hardened-policy locked-down profiles, and non-secure contexts
 * (http://) return false here — we hide the Passkey UI in those cases
 * instead of letting it crash later.
 */
export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    window.isSecureContext === true
  );
}

export async function listPasskeys(): Promise<PasskeyEntry[]> {
  const res = await listWebAuthnCredentials();
  return res.credentials
    .filter((c): c is typeof c & { credentialId: string } => typeof c.credentialId === 'string')
    .map((c) => ({
      credentialId: c.credentialId,
      name: c.friendlyCredentialName ?? 'Passkey',
      createdAt: (c.createdAt ?? new Date()).toISOString(),
      ...(c.authenticatorAttachment ? { attachment: c.authenticatorAttachment } : {}),
    }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/**
 * Registers a passkey for the currently-signed-in user on this device. Throws
 * on cancellation, denial, or platform-authenticator absence — the dialog
 * surfaces those as PT-BR copy.
 */
export async function addPasskey(): Promise<void> {
  await associateWebAuthnCredential();
}

export async function removePasskey(credentialId: string): Promise<void> {
  await deleteWebAuthnCredential({ credentialId });
}
