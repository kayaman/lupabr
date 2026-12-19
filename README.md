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

## Access

Access is public: `var.open_access = true` (default) lets anyone sign up with Google or email/password, and the per-user daily `/ask` quota is the cost guard. Setting `open_access = false` and applying returns to the admin-only closed beta, gated by `ADMIN_EMAILS` (comma-separated, default `m@rco.sh`) in the PreSignUp Lambda and in `/ask` and `/conversations` (JWT `email` claim); the web app is rebuilt from the same Terraform output on its next deploy.

Google sign-in is on when `var.google_client_id` is set and the client secret is in Secrets Manager under `lupabr/google-oauth-client-secret`. A first Google sign-in with the same verified email as an existing email/password account is linked to it by the PreSignUp trigger (same `sub`, history and quota).

In closed-beta mode, public visitors land on a waitlist form at `app.lupabr.com`; each new signup writes to DynamoDB (`PK="WAITLIST"`) and publishes to the `lupabr-prod-waitlist-signups` SNS topic, which emails the address in `var.waitlist_notify_email` (default `m@rco.sh`).

To add a new admin: edit `var.admin_emails` (in `infra/terraform.tfvars` or your wrapper) and `terraform apply`. The change updates the env on both the `ask` and `presignup` Lambdas in a single deploy.

**SNS subscription**: the topic email subscription requires a one-time confirmation click in `m@rco.sh`'s inbox after the first apply. Until confirmed, waitlist signups still land in DDB but no notification email goes out.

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
