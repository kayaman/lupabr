variable "project" { type = string }
variable "stage" { type = string }
variable "alert_email" {
  type        = string
  description = "Where AWS Budgets alerts are delivered"
}
variable "thresholds" {
  type        = list(number)
  description = "Monthly USD budgets that should trigger alerts at 80% forecasted + 100% actual"
  default     = [100, 500, 1000]
}
