variable "region" {
  type    = string
  default = "us-east-1"
}

variable "project" {
  type    = string
  default = "lupabr"
}

variable "stage" {
  type    = string
  default = "prod"
}

variable "domain" {
  type    = string
  default = "lupabr.com"
}

variable "github_owner" {
  type    = string
  default = "kayaman"
}

variable "github_repo" {
  type    = string
  default = "lupabr"
}

# Amazon Nova 2 Lite: Anthropic models on this account are blocked by an
# AWS Marketplace payment-instrument error (INVALID_PAYMENT_INSTRUMENT).
# Converse is model-neutral, so switching back to Claude is only this value
# (e.g. "us.anthropic.claude-sonnet-4-6") once billing is fixed.
variable "bedrock_model_id" {
  type    = string
  default = "us.amazon.nova-2-lite-v1:0"
}

variable "lambda_artifacts_path" {
  type        = string
  description = "Path to backend dist/ relative to terraform root"
  default     = "../../backend/dist"
}

variable "alert_email" {
  type        = string
  description = "Email for AWS Budgets and operational alerts"
  default     = "m@rco.sh"
}

# Public access: anyone may sign up and call /ask, within the daily quota.
# Set false to fall back to the admin-only beta (admin_emails) without a
# code change: PreSignUp, /ask and /conversations all read it.
variable "open_access" {
  type    = bool
  default = true
}

# Google sign-in. Empty client ID = Google IdP not created (the web app hides
# the button). The client secret is never in code: put it in Secrets Manager
# under google_client_secret_name, then set google_client_id.
variable "google_client_id" {
  type        = string
  description = "Google OAuth web client ID (public value); empty disables Google sign-in"
  default     = "842989578062-977s529qmpi32q3bscrlbf4k1bnnme7r.apps.googleusercontent.com"
}

variable "google_client_secret_name" {
  type        = string
  description = "Secrets Manager secret holding the Google OAuth client secret (plain string)"
  default     = "lupabr/google-oauth-client-secret"
}

# Admins: used only when open_access = false (and for anything admin-only).
variable "admin_emails" {
  type        = string
  description = "Comma-separated list of admin emails for the closed beta"
  default     = "m@rco.sh"
}

# Cognito subs with no daily /ask limit. Matched on sub (immutable), not
# email. 44b83498-... is the owner account (m@rco.sh).
variable "quota_exempt_subs" {
  type        = string
  description = "Comma-separated Cognito subs exempt from the daily /ask quota"
  default     = "44b83498-10f1-70be-9b91-b7b7f61986c5"
}

# Daily per-user budget for /ask, in usage units = input tokens +
# 4 x output tokens (see backend/src/lib/quota.ts). ~60k units per answer.
variable "daily_unit_limit" {
  type        = number
  description = "Daily per-user /ask budget in weighted token units"
  default     = 300000
}

variable "waitlist_notify_email" {
  type        = string
  description = "Address that receives SNS notifications for new waitlist signups"
  default     = "m@rco.sh"
}

# IX-2: cost-allocation tags. Activate in Billing console → Cost allocation
# tags → user-defined → check `CostCenter`, `Owner`, and `Component` to make
# them queryable in Cost Explorer / Budgets. Phase 2 (this PR) layers
# `Component` on per-module via aliased aws providers in main.tf.
variable "cost_center" {
  type        = string
  description = "Cost-allocation tag applied to every resource via default_tags"
  default     = "engineering"
}

variable "owner" {
  type        = string
  description = "Cost-allocation tag identifying who is accountable"
  default     = "marco"
}
