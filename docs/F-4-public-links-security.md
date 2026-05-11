# NF-F-4 — Public read-only conversation links

**Status:** Spec — pending security review before any implementation work begins.
**Linear:** WDN-372
**Owner:** TBD
**Last updated:** 2026-05-09

This document is the security review gate for F-4. The feature does not ship until a reviewer signs off in this file (see _Sign-off_ at the bottom).

---

## 1 · Goal

Let a signed-in user mint a share URL for one of their conversations. Anyone with the URL — no Cognito sign-in, no allowlist check — sees a stripped-down read-only view for **30 days**.

In product terms: today citizens have to take screenshots or paste plain text to share an answer. F-4 turns "Lupa" into something a journalist can link to from an article and a citizen can drop into WhatsApp.

## 2 · Threat model

This is the **first unauthenticated read of conversation content** in the system. Everything else under `api.lupabr.com` is JWT-protected behind Cognito + the closed-beta allowlist.

The data we are about to expose has these properties:

- The user's question (PT-BR free text, up to 2 000 chars).
- The assistant turns (lead/body/callout/charts/tables — already brand-styled and grounded in Portal sources).
- The cited source URLs and structured fields (kind/id/orgao/valor/notas) — already public on `portaltransparencia.gov.br`.

It does **not** contain:

- The user's email, phone, name, sub, or any Cognito claim.
- Other conversations of the same user (one share token = one conversation).
- The user's quota state, feedback, or stars/collections.

The threat actors we are designing against:

| Actor | Motivation | Capability |
|---|---|---|
| **Casual stumbler** | Curious | Has the URL because someone shared it intentionally. Read-only is fine. |
| **URL guesser / scraper** | Mass harvest | Tries random tokens. |
| **Malicious sharer** | Doxxing / harassment | Crafts a question with a real CPF or sensitive personal note, then shares the URL widely. |
| **Targeted abuser** | Reputation attack | Captures a victim's session, mints a link, posts it. |
| **Bot farms** | SEO / spam | Hammer the public endpoint to mine tokens or DDoS the Lambda. |

## 3 · Token design

```
SHARE-2026-Wnn-<22 chars base32 from crypto.randomBytes(16)>
```

- **Entropy:** 16 random bytes (128 bits) = ~3 × 10³⁸ keyspace. A scraper hammering 1 000 req/s would need >10²⁵ years to land one valid token. Concretely unguessable.
- **Charset:** Crockford base32 (no `0`/`O`, no `1`/`I`, no `=`). URL-safe, no escaping, copy-paste-safe.
- **Visible prefix `SHARE-2026-Wnn-`** so support / abuse-response can grep CloudWatch logs by year+ISO-week without cracking the random portion. The prefix is non-secret; only the trailing 22 chars are.
- **No correlation with conversation id, user sub, or timestamp** — the token itself does not leak the underlying CONV# ULID or USER# sub. DDB stores the mapping; the URL doesn't.

## 4 · Data model

```
PK = "SHARE#<token>"
SK = "DETAIL"
ownerSub: string          # USER#<sub>
conversationId: string    # ULID
createdAt: string         # ISO 8601
expiresAt: number         # epoch seconds, 30 days from createdAt
revokedAt?: string        # set when the owner kills the link
```

- **30-day TTL** via DDB native TTL on `expiresAt`. After expiry, GET returns `410 Gone` (not 404 — distinguishes "never existed" from "expired").
- **Revocation** is a separate field, not deletion. Revoked tokens stay queryable by support but the GET handler refuses them with `410 Gone`.
- **One token per share action**, never reused. Re-sharing the same conversation mints a fresh token (old one stays valid until TTL). Avoids the ambiguity of "did I rotate it?"

We do **not** add a counter / "view count" field in v1. That is one more thing to lie about and adds a write per read.

## 5 · API surface

```
POST /conversations/:id/share        # JWT-protected; mint a token
  Body: {}
  Response: 200 { token, url, expiresAt }   (url = https://app.lupabr.com/c/<id>?t=<token>)
           404 not_found                    (id doesn't exist for this user)
           503 feature_disabled              (PUBLIC_LINKS_ENABLED=false)
           429 quota                        (per-user mint rate limit, see §7)

DELETE /conversations/:id/share/:token  # JWT-protected; revoke a token
  Response: 204
           404 not_found

GET /share/:token                    # PUBLIC, no auth
  Response: 200 { conversation: { question, turns, sources, asOf }, ownerLabel: "público" }
           410 gone                  (revoked or expired)
           404 not_found             (token never existed)
           503 feature_disabled
```

The public GET strips:
- Conversation `starred` / `collection` / `updatedAt`.
- Feedback records.
- Anything keyed by `userSub`.

The frontend route is `/c/:id?t=<token>`. The id in the URL is **not used for authorization** — it's a UX convenience so the path is human-readable. The token is the only auth credential.

## 6 · Frontend "public viewer" page

A dedicated read-only React route at `/c/:id`:

- Hidden composer.
- Hidden sidebar (no list of someone else's conversations).
- Hidden Atualizar / Refazer / Simplificar buttons (would require the original user's quota).
- Hidden feedback thumbs.
- The only interactive controls are: per-block PNG export (NF-F-2), share-text (NF-F-3), source drawer (NF-E-1), and "Abrir esta pergunta no Lupa" CTA which pre-fills `app.lupabr.com/?ask=<question>` for a logged-in viewer.
- `<meta name="robots" content="noindex,nofollow">` on the public viewer route. Search engines should not index shared conversations. Owners can opt in to indexing in v2 if there's demand.

## 7 · Defenses against abuse

- **Mint rate limit:** 5 share-token mints per user per day. Stops a compromised account from minting thousands of tokens. Implemented as a counter under `USER#<sub>` `SHARE-MINTS#YYYY-MM-DD-BR`, atomic ADD with a daily TTL.
- **Read rate limit:** API Gateway stage-level throttle on `GET /share/{token}` at **20 req/s burst, 10 req/s sustained**, per source IP via the existing `aws_apigatewayv2_stage` config. Same shape as the public `/trending` route already shipped in NF-D-1.
- **Token enumeration alarm:** CloudWatch alarm fires if the public Lambda's 4xx rate > 50 req/min for 5 minutes. Most legitimate readers land on a valid token; a scraper produces a 4xx flood.
- **Owner takedown surface:** the owner sees a "Coleções > Compartilhados" section in their sidebar listing active tokens with a one-tap revoke. Plus: any DELETE conversation immediately revokes all its share tokens.

## 8 · Owner-side UX guardrails

When a user clicks "Compartilhar como link público" the dialog explicitly says:

> Qualquer pessoa com este link verá a sua pergunta e a resposta completa, sem precisar fazer login. Por 30 dias. Não inclua dados sensíveis (CPF, dados médicos, contas pessoais) na pergunta.

The dialog has a `confirm` checkbox. We don't mint until the user ticks it. Friction is intentional — citizens habitually paste Lupa screenshots into WhatsApp; a one-click public link without a warning would catch some of them off guard.

## 9 · Implementation gates

Ship only when **all of these are true**:

- [ ] This document is reviewed and signed off (see §11).
- [ ] `PUBLIC_LINKS_ENABLED` env var defaults to `false` on both Lambdas, so accidental deploys don't activate it.
- [ ] First deploy goes out with the flag still off and the routes returning 503; second deploy flips it.
- [ ] The dedicated `/share/:token` route has its own Lambda (mirrors NF-D-1 trending) so the public surface area cannot reach the JWT-protected `ask` / `conversations` Lambdas.
- [ ] CloudWatch alarm + dashboard for the public Lambda is provisioned in the **same Terraform PR** that introduces the route.
- [ ] The owner-side dialog with confirm-checkbox is in the implementation PR — not deferred.
- [ ] `<meta robots noindex>` is on the public viewer route in the implementation PR.

## 10 · Open questions for review

1. Should we **scrub the question text** server-side for things that look like CPFs / phone numbers, or trust the owner-side warning?
   - Pro scrub: defense in depth. Citizens type CPFs by reflex.
   - Con scrub: false positives (random 11-digit numbers in transparency data are real).
   - Proposal: log a structured warning when the question matches `/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/` so we can monitor the rate, but don't block. Revisit after 30 days of data.

2. Do we ever **email the owner** when their public link is accessed?
   - Pro: useful "your link was viewed" signal.
   - Con: SES + email-template work + unsubscribe handling.
   - Proposal: defer. The takedown surface is the v1 story.

3. Do we want **per-link analytics** (view count) eventually?
   - If yes, design now to keep the schema flexible. Add `viewCount` (atomic ADD on every GET) and surface it in the takedown surface.
   - Decision: defer to v2 unless reviewer wants it.

## 11 · Sign-off

| Reviewer | Role | Date | Comments |
|---|---|---|---|
|  |  |  |  |

Once this section has at least one sign-off, open the implementation PR and reference this commit hash.
