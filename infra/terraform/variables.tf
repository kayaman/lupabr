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

variable "claude_model" {
  type    = string
  default = "claude-sonnet-4-6"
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
