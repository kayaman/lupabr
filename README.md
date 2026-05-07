# Lupa Brasil

> Converse com os dados do Portal da Transparência.

Lupa Brasil is a conversational AI product layered over Brazil's [Portal da Transparência](https://portaltransparencia.gov.br) — the federal government's open spending data portal. Ask questions in natural language and get back sourced answers with charts and citations.

## Repository layout

```
design-system/         # design tokens + brand SVGs (single source of truth)
apps/
  marketing/           # static HTML/CSS landing site → lupabr.com
  web-app/             # Vite + React + TS chat SPA → app.lupabr.com
backend/               # Node 20 Lambdas (Claude + Portal da Transparência)
infra/
  bootstrap/           # one-shot: TF state, OIDC provider, bootstrap role
  terraform/           # main infra (modular)
.github/workflows/     # CI + path-filtered deploys (OIDC-authenticated)
```

## Development

Requires Node 20 (`nvm use`) and npm 10+.

```bash
npm install

# marketing — static HTML, served via http-server
npm run dev:marketing

# web app — Vite dev server
npm run dev:web-app

# backend — vitest watch on the Lambdas
npm run dev:backend
```

## Production URLs

| | |
|---|---|
| Marketing | https://lupabr.com |
| Web app | https://app.lupabr.com |
| API | https://api.lupabr.com |
| Auth (Cognito hosted UI) | https://auth.lupabr.com |

## Deployment

All deploys run from GitHub Actions on push to `main`, authenticated via OIDC (no long-lived AWS credentials in the repo).

| Trigger path | Workflow |
|---|---|
| `apps/marketing/**` or `design-system/**` | `deploy-marketing.yml` |
| `apps/web-app/**` or `design-system/**` | `deploy-web-app.yml` |
| `backend/**` or `infra/**` | `deploy-backend.yml` |

Pull requests run `ci.yml` — `terraform plan`, Biome lint, and Vitest.

## Closed-beta access

Sign-up is gated by an allowlist of emails AND phone numbers. Both must be on the list before a user can register; phone is verified via SMS OTP after first sign-in.

```bash
# Add a beta tester
node backend/scripts/allowlist.mjs add email someone@example.com
node backend/scripts/allowlist.mjs add phone +5511999999999 "Press · Folha"

# List + remove
node backend/scripts/allowlist.mjs list email
node backend/scripts/allowlist.mjs remove email someone@example.com
```

**SNS sandbox**: Cognito SMS starts in AWS SNS's sandbox mode — messages only deliver to phones explicitly verified via `aws sns create-sms-sandbox-phone-number`. To go general-availability, open an AWS Support case (Service: SNS → SMS → Production access). Approval typically takes 24–48h.

## Initial provisioning

Before the first CI deploy can succeed, **run the bootstrap once with personal AWS credentials** to create the Terraform state bucket, the lock table, and the GitHub OIDC role. See `infra/bootstrap/README.md`.

After bootstrap:

```bash
cd infra/terraform
terraform init
terraform apply
```

Then push to `main` — subsequent deploys are fully automated.

## Brand and design system

Visual identity (azul + amarelo + verde + branco — Brazilian flag palette, deepened for screens), PT-BR voice, and component conventions are defined under `design-system/`. **Read `design-system/colors_and_type.css` for the authoritative tokens.** Both apps include the file directly; do not duplicate values into component CSS.
