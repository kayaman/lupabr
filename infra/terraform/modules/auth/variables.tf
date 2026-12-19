variable "project" { type = string }
variable "stage" { type = string }
variable "domain" { type = string }
variable "zone_id" { type = string }
variable "acm_cert_arn" { type = string }
variable "app_callback" { type = string }
variable "app_logout" { type = string }
variable "marketing_url" { type = string }
variable "presignup_lambda_arn" {
  type        = string
  description = "ARN of the PreSignUp Lambda trigger (closed-beta admin gate)"
}
variable "google_client_id" {
  type    = string
  default = ""
}
variable "google_secret_name" {
  type    = string
  default = ""
}
