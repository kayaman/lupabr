variable "project" { type = string }
variable "stage" { type = string }
variable "name" { type = string }
variable "fqdn" { type = string }
# Apex of the public domain (e.g. lupabr.magj.dev); the security-headers
# CSP derives the api./auth. hostnames from it.
variable "apex_domain" { type = string }
variable "zone_id" { type = string }
variable "acm_cert_arn" { type = string }
variable "spa_fallback" {
  type    = bool
  default = false
}
variable "bucket_name" { type = string }
