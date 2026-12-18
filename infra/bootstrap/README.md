# Bootstrap

Run **once**, with personal AWS credentials that have admin permissions in the target account, to create the prerequisites the main Terraform stack needs:

- S3 bucket `lupabr-tf-state` (versioned, encrypted, blocked from public access) — Terraform state.
- DynamoDB table `lupabr-tf-lock` — Terraform state lock.
- IAM OIDC provider `token.actions.githubusercontent.com`.
- IAM role `lupabr-bootstrap-admin` assumable by the GitHub repo's `main` branch (used by `deploy-backend.yml` to apply `infra/terraform/`).

## Run

```bash
cd infra/bootstrap
terraform init
terraform apply -var 'github_owner=kayaman' -var 'github_repo=lupabr'
```

State for **bootstrap itself** lives locally in `infra/bootstrap/terraform.tfstate`. Commit it. (Bootstrap creates the state bucket; it can't store its own state in that bucket.)

After this runs once, `cd infra/terraform && terraform init` will pick up the S3 backend and proceed normally.

## After bootstrap

The main stack references **existing** Secrets Manager entries by name (no placeholders are created):

- `PORTAL_TRANSPARENCIA_TOKEN` — Portal da Transparência API token

The portal token is accepted in either plain-string or JSON format (`backend/src/lib/secrets.ts` auto-detects).

Bedrock uses the Lambda execution role. The default model is `us.anthropic.claude-sonnet-4-6`. Ensure the AWS account has access to this model and complete any required Anthropic model-use onboarding in Bedrock. The Terraform role grants `bedrock:InvokeModel` for the US inference profile and its foundation model.

If you point at different secret names, edit the `data "aws_secretsmanager_secret"` blocks in `infra/terraform/main.tf`.

Then push to `main` — `deploy-backend.yml` runs `terraform apply` end-to-end.
