variable "project" { type = string }
variable "stage" { type = string }
variable "domain" { type = string }
variable "zone_id" { type = string }
variable "acm_cert_arn" { type = string }
variable "cors_origin" { type = string }
variable "user_pool_id" { type = string }
variable "user_pool_client_id" { type = string }
variable "ddb_table_name" { type = string }
variable "ddb_table_arn" { type = string }
variable "portal_secret_arn" { type = string }
variable "portal_secret_name" { type = string }
variable "bedrock_model_id" { type = string }
variable "lambda_artifacts_path" { type = string }

# NF PWA-5: VAPID public key for the conversations Lambda. The matching
# private key lives in Secrets Manager and is used by the (future) push
# sender. Public key is non-secret and shipped to the browser at
# GET /push/vapid-public-key. Defaults empty so the feature stays disabled
# until a key is generated:
#   web-push generate-vapid-keys
variable "vapid_public_key" {
  type    = string
  default = ""
}

# NF PWA-5 phase 2: ARN + name of the Secrets Manager entry that holds
# the VAPID *private* key. Both default empty so the ask Lambda's push
# fanout no-ops until an operator runs `web-push generate-vapid-keys`,
# stores the private key as a SecretString, and wires this variable up
# from the root main.tf. When non-empty we both grant the Lambda role
# `secretsmanager:GetSecretValue` on this ARN and pass the secret name
# through as `VAPID_PRIVATE_SECRET_ID` so backend/src/lib/secrets.ts can
# resolve it.
variable "vapid_private_secret_arn" {
  type    = string
  default = ""
}
variable "vapid_private_secret_name" {
  type    = string
  default = ""
}

# NF-F-4 phase 1: feature flag for public conversation share links. When
# false (the default), the mint / revoke / public-read routes all return
# 503. Flip to true in a follow-up apply, after smoke-testing the 503s,
# to activate the feature end-to-end.
variable "public_links_enabled" {
  type    = bool
  default = false
}

# NF-F-4 phase 1: origin embedded into minted share URLs returned to the
# user. Default matches the production app domain; staging would override.
variable "app_origin" {
  type    = string
  default = "https://app.lupabr.magj.dev"
}

# Admin-only beta. Comma-separated, case-insensitive. Read by both the
# `ask` handler (rejects non-admin JWTs with 403) and the `presignup`
# trigger (rejects non-admin sign-ups).
variable "admin_emails" {
  type    = string
  default = "m@rco.sh"
}

variable "daily_unit_limit" {
  type    = number
  default = 300000
}

variable "quota_exempt_subs" {
  type    = string
  default = ""
}

# Address that receives SNS notifications for new waitlist signups.
variable "waitlist_notify_email" {
  type    = string
  default = "m@rco.sh"
}
