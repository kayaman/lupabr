variable "project" { type = string }
variable "stage" { type = string }
variable "name" { type = string }
variable "fqdn" { type = string }
variable "zone_id" { type = string }
variable "acm_cert_arn" { type = string }
variable "spa_fallback" {
  type    = bool
  default = false
}
variable "bucket_name" { type = string }
