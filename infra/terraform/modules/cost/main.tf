# IX-1: AWS Budgets cost alerts.
# Three monthly budgets at $100 / $500 / $1000 (configurable). Each fires at:
#   - 80% forecasted (early warning)
#   - 100% actual    (we already crossed the line)

resource "aws_sns_topic" "cost_alerts" {
  name = "${var.project}-${var.stage}-cost-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.cost_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_budgets_budget" "monthly" {
  for_each = { for t in var.thresholds : tostring(t) => t }

  name              = "${var.project}-${var.stage}-monthly-${each.key}"
  budget_type       = "COST"
  limit_amount      = tostring(each.value)
  limit_unit        = "USD"
  time_unit         = "MONTHLY"
  time_period_start = "2026-05-01_00:00"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.cost_alerts.arn]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.cost_alerts.arn]
  }
}
