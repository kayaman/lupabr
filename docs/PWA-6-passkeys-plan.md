# NF PWA-6 — Passkeys (WebAuthn) as the primary sign-in

**Status:** Spec — pending Cognito user-pool configuration before implementation.
**Linear:** WDN-283
**Owner:** TBD
**Last updated:** 2026-05-09

This document is the implementation gate for PWA-6. The frontend code can't ship until the Cognito user pool exposes passkey factors, and that's an AWS-console / Terraform change that's worth doing in a dedicated PR with a reviewer's eyes on the security posture.

---

## 1 · Goal

A first-time visitor creates an account with Face ID / Touch ID / Windows Hello / a hardware key — no password, no email round-trip. Returning visitors see Conditional UI autofill on the email field. Password remains as a fallback for users who insist or whose device lacks a platform authenticator.

## 2 · Why now

The closed-beta allowlist + email + phone OTP flow (WDN's earlier work) is solid but slow. Citizens drop off at the OTP step; journalists hit the SMS sandbox limits; everyone has at least one device with biometric auth. Passkeys cut sign-in time from ~30s to ~2s on the second visit.

## 3 · AWS Cognito user-pool changes (gates this issue)

Cognito added passkey support in 2024 via the `WebAuthnConfiguration` block plus `PreferredFirstFactorPriority`. None of that is currently set on `lupabr-prod-users`.

**Required Terraform (in `infra/terraform/modules/auth/`):**

```hcl
resource "aws_cognito_user_pool" "this" {
  # ... existing config ...

  user_pool_add_ons {
    advanced_security_mode = "ENFORCED"  # required for the WebAuthn factor
  }

  # NEW — passkey policy
  web_authn_configuration {
    relying_party_id        = "lupabr.com"
    user_verification       = "preferred"
  }

  # NEW — make passkey the preferred first factor; password stays as fallback
  sign_in_policy {
    allowed_first_auth_factors = ["WEB_AUTHN", "PASSWORD"]
  }
}
```

**Provider-version check:** the `web_authn_configuration` and `sign_in_policy` blocks landed in `hashicorp/aws` v5.66.0+. Bump the provider in `infra/terraform/versions.tf` if needed (current is v5.65.0).

**Quota check:** Cognito Advanced Security has a per-MAU cost (~$0.05/MAU). Worth signaling to ops before flipping it on.

## 4 · Frontend implementation plan (post-Cognito)

Once the user pool exposes the WebAuthn factor, frontend work is:

### 4.1 — Passkey enrollment flow (signed-in user adds a passkey)

```
[user signed in via password OTP]
  → Settings page → "Configurar acesso por passkey"
    → Amplify v6 helper:
        await associateWebAuthnCredential();
      under the hood:
        navigator.credentials.create({ publicKey: serverChallenge })
        → AdminAddUserDeviceCredential to Cognito
    → toast "Passkey configurada para este dispositivo"
```

### 4.2 — Passkey sign-in flow (returning user)

```
[sign-in screen]
  email input has autocomplete="webauthn"
  → on focus, browser shows Conditional UI with available passkeys
    → user picks one
    → Amplify:
        await signIn({ username: email, options: { authFlowType: 'USER_AUTH', preferredChallenge: 'WEB_AUTHN' } });
    → JWT in hand, redirect to /
```

### 4.3 — Fallback

- "Entrar com senha" link always visible. The passkey UI is preferred but never blocks.
- Devices without platform authenticator (older Android, Linux without YubiKey) only see the password path.

## 5 · Security considerations

- **Relying-party ID = `lupabr.com`** (parent domain). This lets passkeys created under `app.lupabr.com` work on the marketing `lupabr.com` if we ever add a sign-in there. RP ID can NOT be more specific than the origin's hostname.
- **`user_verification: preferred`** — asks for biometric/PIN when available, falls back to presence-only on devices that can't (USB security keys without a fingerprint reader). `required` would lock those out; `discouraged` is a UX disaster on shared devices.
- **No fallback to insecure factors.** `allowed_first_auth_factors` is exactly `[WEB_AUTHN, PASSWORD]`. SMS-only is excluded (still used as a second factor / for phone verification, but never as a primary).
- **Account recovery** stays on email + phone OTP — same as today. The passkey isn't a recovery method; if the user loses every passkey, they fall back to password reset.
- **Cross-device flows** (hybrid transport, "use a passkey from another device") just work via the OS-level passkey UI; no extra code on our side.

## 6 · Test plan (after implementation lands)

- [ ] iOS 17+ Safari: sign up → "Use Face ID to set up a passkey" → next visit shows Face ID prompt automatically.
- [ ] Android 14+ Chrome: same flow with the system biometric.
- [ ] Windows 11 Chrome/Edge: Windows Hello PIN/face/fingerprint.
- [ ] macOS Safari/Chrome: Touch ID.
- [ ] YubiKey (USB-C, no biometric): sign-in works with `preferred` UV, prompts for touch only.
- [ ] Linux Chrome (no platform authenticator): passkey UI is hidden; only password path shown.
- [ ] Account recovery: forgot-password from a device with a passkey → password reset still works; existing passkeys keep working.

## 7 · Implementation gates

Ship only when:

- [ ] Cognito user pool's `web_authn_configuration` and `sign_in_policy` are deployed and verified via the AWS console.
- [ ] AWS provider version is ≥ v5.66.0.
- [ ] Advanced Security cost approved by ops (~$0.05/MAU).
- [ ] Amplify SDK on `aws-amplify@6.17+` (already on 6.17.0 — no bump needed).
- [ ] This document is reviewed and signed off (see §9).

## 8 · Out of scope (separate work if/when needed)

- Discoverable credentials enumeration UI ("manage your passkeys") — useful but secondary.
- TOTP as a third factor — Cognito supports it; not a PWA-6 concern.
- Server-side passkey administration tools (Cognito console covers it).

## 9 · Sign-off

| Reviewer | Role | Date | Comments |
|---|---|---|---|
|  |  |  |  |

Once this section has at least one sign-off, open the implementation PR.
