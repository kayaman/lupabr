# Lupa Brasil

> Converse com os dados do Portal da Transparência.

Lupa Brasil is a conversational AI product layered over Brazil's [Portal da Transparência](https://portaltransparencia.gov.br) — the federal government's open spending data portal. Ask questions in natural language and get back sourced answers with charts and citations.

## Repository layout

```
design-system/         # design tokens + brand SVGs (single source of truth)
apps/
  marketing/           # static HTML/CSS landing site → lupabr.magj.dev
  web-app/             # Vite + React + TS chat SPA → app.lupabr.magj.dev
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
| Marketing | https://lupabr.magj.dev |
| Web app | https://app.lupabr.magj.dev |
| API | https://api.lupabr.magj.dev |
| Auth (Cognito hosted UI) | https://auth.lupabr.magj.dev |

## Deployment

All deploys run from GitHub Actions on push to `main`, authenticated via OIDC (no long-lived AWS credentials in the repo).

| Trigger path | Workflow |
|---|---|
| `apps/marketing/**` or `design-system/**` | `deploy-marketing.yml` |
| `apps/web-app/**` or `design-system/**` | `deploy-web-app.yml` |
| `backend/**` or `infra/**` | `deploy-backend.yml` |

Pull requests run `ci.yml` — `terraform plan`, Biome lint, and Vitest.

## Closed-beta access

Sign-up is gated by `ADMIN_EMAILS` (comma-separated, default `m@rco.sh`). The Cognito PreSignUp Lambda rejects any email not on that list, and the `/ask` and `/conversations` Lambdas enforce the same gate from the JWT's `email` claim. Public visitors land on a waitlist form at `app.lupabr.magj.dev`; each new signup writes to DynamoDB (`PK="WAITLIST"`) and publishes to the `lupabr-prod-waitlist-signups` SNS topic, which emails the address in `var.waitlist_notify_email` (default `m@rco.sh`).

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
