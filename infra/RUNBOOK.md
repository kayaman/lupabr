# Lupa Brasil — operational runbook

> Goal: a new on-call engineer restores service from backups within **4 hours**, working only from this file. No tribal knowledge required.

## Service-level targets

| Target | Value | Means |
|---|---|---|
| **RTO** (recovery time objective) | **4 hours** | from incident declaration to user-visible service restored |
| **RPO** (recovery point objective) | **1 hour** | maximum acceptable data loss measured from incident time |

Both are derived from the data we hold (chat history, conversation metadata, feedback, share tokens) and our acceptable customer-visible outage window for an early-stage product. Tighten as we add paid tiers or LGPD-sensitive workflows.

## Incident response flow

1. **Detect** — page fires from CloudWatch alarm (Lambda 5xx, API Gateway 5xx, anomalous DDB throttling) or a manual user report.
2. **Declare** — open an incident channel in Slack named `inc-YYYY-MM-DD-<short>`. Post the symptom + current time.
3. **Triage** — establish whether it's a software bug, infra outage, regional outage, data loss, or compromise. Decide which sections of this runbook apply.
4. **Mitigate** — preferred order: (a) revert recent deploy, (b) feature-flag the bad code path, (c) redirect traffic, (d) restore from backup.
5. **Communicate** — every 30 min: post status to `#status-internal`. If user-visible >15 min, post to `lupabr.magj.dev/status` (when it exists; for now, marketing footer "Estamos investigando…").
6. **Resolve** — declare service restored. Capture the timeline, root cause hypothesis, and customer impact.
7. **Postmortem** — within 5 working days, write a blameless postmortem in `docs/postmortems/YYYY-MM-DD-<short>.md`.

## Escalation contacts

| Role | Person | Contact |
|---|---|---|
| Primary on-call | Marco Antonio Gonzalez Junior | m@rco.sh |
| Backup on-call | (open) | — |
| AWS Enterprise Support | n/a (Developer plan) | open ticket via console |
| Anthropic API support | per dashboard | https://console.anthropic.com |
| Domain (magj.dev / lupabr.magj.dev) | GoDaddy registrar; Route 53 zone `magj.dev` (same account) | password manager → "magj.dev registrar" |

## Per-component restore

### DynamoDB — `lupabr-prod` (primary data store)

- **Backups available**: continuous PITR (35-day window) + on-demand snapshots. Verified at `infra/terraform/modules/data/main.tf:43`.
- **Deletion protection**: enabled (`deletion_protection_enabled = true`).
- **Restore — point-in-time** (RPO ≤ seconds for the chosen restore time):
  1. AWS console → DynamoDB → Backups → "Restore to point in time".
  2. Source table `lupabr-prod`, target table `lupabr-prod-restore-<YYYYMMDD-HHMM>`.
  3. Pick the restore time (default: 5 minutes before the incident).
  4. Wait for restore (minutes for our table size, hours for very large tables).
- **Cut over**:
  1. Update `DDB_TABLE` env var on every Lambda to point at the restored table (`terraform apply -var ddb_table_name_override=…`, or update Lambda env directly via console for speed).
  2. Verify a `/conversations` round-trip from the web app.
  3. Once stable, rename: drop or rename the original `lupabr-prod`, rename `lupabr-prod-restore-…` to `lupabr-prod`, redeploy stack with the canonical name.
- **Verification**: count items in the restored table matches the historical metric within ~1%.

### Terraform state bucket — `lupabr-tf-state`

- **Backups available**: S3 versioning is on (provisioned in `infra/bootstrap/main.tf`).
- **Restore — overwritten/deleted state object**:
  1. AWS console → S3 → `lupabr-tf-state` → enable "Show versions".
  2. Locate the last good version of `prod/terraform.tfstate`.
  3. Right-click → "Restore" (creates a new latest version equal to the chosen prior version).
- **Restore — bucket-wide loss** (e.g., accidental delete + replication lag):
  1. If XIII-2 cross-region replication has shipped: pull the latest object from `lupabr-tf-state-replica` (us-west-2). Otherwise: there is **no off-region copy today** — accept that loss means re-running `terraform import` against live AWS.

### Cognito user pool — `lupabr-prod`

- **Backups available**: when VI-5 ships (export Lambda). **No automated backup today.**
- **Manual export (run quarterly during the tabletop)**:
  1. AWS CLI: `aws cognito-idp list-users --user-pool-id <pool-id> --output json > cognito-users-$(date +%F).json`
  2. Store under `s3://lupabr-cognito-snapshots/` (KMS-encrypted, 1-year lifecycle).
- **Restore**:
  1. Re-create the user pool via `terraform apply` of the `auth` module.
  2. Bulk-import users with `aws cognito-idp admin-create-user` per user from the JSONL export. Users will need to reset passwords.
  3. **Limitation**: SRP password verifiers cannot be exported. Restored users must complete forced password reset on first sign-in.

### Secrets Manager — runtime API tokens

- **Backups available**: AWS Secrets Manager has built-in versioning (default 24h recovery on delete).
- **Source of truth**: the team's password manager. Both secrets (`magj/anthropic-api-key`, `PORTAL_TRANSPARENCIA_TOKEN`) MUST be stored there.
- **Restore**:
  1. AWS console → Secrets Manager → recover deleted secret (within recovery window) **or** re-create from the password manager.
  2. Lambdas pick up the new value via the cached read in `backend/src/lib/secrets.ts` after the cache TTL (currently 5 min); for an emergency, force a Lambda config update to invalidate.

### IAM roles + GitHub OIDC

- **Source of truth**: `infra/terraform/`. No manual role edits — every change goes through `terraform apply`.
- **Restore**:
  1. `cd infra/terraform && terraform apply` from the bootstrap admin role recreates all roles to the committed state.
  2. If the bootstrap-admin role itself is lost: re-run `infra/bootstrap/` from a personal AWS admin session. See `infra/bootstrap/README.md`.

### CloudFront / Route 53

- Both fully reproducible from `terraform apply` — no separate backup needed. Distribution and ACM certs are in code at `infra/terraform/modules/static-site/main.tf` and `auth/main.tf`.

## End-to-end recovery from a fresh AWS account

This is the worst-case scenario. Verified target: complete in **<4 hours**.

1. **AWS account ready** — billing enabled, root MFA on, IAM Identity Center configured, payment method valid.
2. **Personal AWS admin credentials** loaded in your shell.
3. **Bootstrap** —
   ```bash
   cd infra/bootstrap
   terraform init
   terraform apply -var 'github_owner=kayaman' -var 'github_repo=lupabr'
   ```
4. **Re-create runtime secrets** in Secrets Manager from the password manager:
   - `magj/anthropic-api-key`
   - `PORTAL_TRANSPARENCIA_TOKEN`
5. **Apply the main stack** —
   ```bash
   cd ../terraform
   terraform init
   terraform apply
   ```
6. **DNS** — if the registrar is the same, Route 53 zone records are already pointing here; propagation ≤30 min. If the AWS account changed, the registrar's NS records need updating to the new zone's nameservers (publish-then-wait, up to 24 h — outside the 4 h RTO).
7. **Restore data** — see "DynamoDB" section above. If a fresh, empty `lupabr-prod` is acceptable for the recovery scenario (e.g., demo restore), skip this step.
8. **Verify** —
   - `curl -fsS https://api.lupabr.magj.dev/conversations` → returns 401 (auth required) — proves API + auth are wired.
   - Sign-in via the hosted UI → ask one question → answer + sources render.
   - Cognito sign-up flow with a throwaway email → presignup Lambda fires → user lands in chat.

## Known gaps (tracked separately)

- **XII-3 user data export** (Linear WDN-348) — not yet available; for now, exports require manual DDB scripting.
- **XII-4 user account deletion** (WDN-349) — not yet available.
- **XIII-2 cross-region state replication** (WDN-351) — not yet shipped; bucket loss = state must be reconstructed from `terraform import`.
- **XIII-3 multi-region DR decision** (WDN-352) — explicitly accepted single-region risk for now.
- **No automated Cognito user export** — manual quarterly snapshot per the section above until VI-5 ships.

## Tabletop exercise schedule

Run a 1-hour simulated incident **once per quarter** (Q1: Mar, Q2: Jun, Q3: Sep, Q4: Dec — second Tuesday of the month).

- Pick one component and simulate its loss without touching live infra.
- Walk through the relevant section of this runbook from a clean shell.
- Time each step. If any takes >2× the documented duration, file an issue.
- Record the date, scenario, time-to-restore, and gaps in `docs/tabletops/YYYY-Q<n>.md`.

## Maintenance

- **Owner**: primary on-call (above).
- **Review cadence**: read after every postmortem; full re-read every six months.
- **Last verified end-to-end**: not yet (this is the first version of the runbook).
