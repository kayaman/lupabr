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
variable "anthropic_secret_arn" { type = string }
variable "anthropic_secret_name" { type = string }
variable "portal_secret_arn" { type = string }
variable "portal_secret_name" { type = string }
variable "claude_model" { type = string }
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

# Admin-only beta. Comma-separated, case-insensitive. Read by both the
# `ask` handler (rejects non-admin JWTs with 403) and the `presignup`
# trigger (rejects non-admin sign-ups).
variable "admin_emails" {
  type    = string
  default = "m@rco.sh"
}

# Address that receives SNS notifications for new waitlist signups.
variable "waitlist_notify_email" {
  type    = string
  default = "m@rco.sh"
}
