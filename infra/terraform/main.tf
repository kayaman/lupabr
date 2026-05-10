provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project    = var.project
      Stage      = var.stage
      ManagedBy  = "terraform"
      CostCenter = var.cost_center
      Owner      = var.owner
    }
  }
}

# All CloudFront / ACM resources MUST be in us-east-1 — that is also our region,
# so a single provider is enough.

data "aws_caller_identity" "current" {}
data "aws_route53_zone" "primary" {
  name = "${var.domain}."
}

# ---- ACM cert covering apex + wildcard ----
resource "aws_acm_certificate" "wildcard" {
  domain_name               = var.domain
  subject_alternative_names = ["*.${var.domain}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.wildcard.domain_validation_options :
    dvo.domain_name => dvo
  }
  zone_id         = data.aws_route53_zone.primary.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "wildcard" {
  certificate_arn         = aws_acm_certificate.wildcard.arn
  validation_record_fqdns = [for r in aws_route53_record.cert_validation : r.fqdn]
}

# ---- Secrets (referenced from existing Secrets Manager entries) ----
data "aws_secretsmanager_secret" "anthropic" {
  name = "magj/anthropic-api-key"
}

data "aws_secretsmanager_secret" "portal" {
  name = "PORTAL_TRANSPARENCIA_TOKEN"
}

# ---- Cognito ----
# IMPORTANT: aws_cognito_user_pool_domain validates that the *parent* domain
# (lupabr.com) has at least one DNS A record. The marketing CloudFront alias
# provides that, so auth must be created after marketing.
module "auth" {
  source = "./modules/auth"

  project              = var.project
  stage                = var.stage
  domain               = var.domain
  zone_id              = data.aws_route53_zone.primary.zone_id
  acm_cert_arn         = aws_acm_certificate_validation.wildcard.certificate_arn
  app_callback         = "https://app.${var.domain}/"
  app_logout           = "https://app.${var.domain}/"
  marketing_url        = "https://${var.domain}/"
  presignup_lambda_arn = module.api.presignup_function_arn

  depends_on = [module.marketing]
}

# ---- DynamoDB ----
module "data" {
  source = "./modules/data"

  project = var.project
  stage   = var.stage
}

# ---- Backend Lambdas + HTTP API ----
module "api" {
  source = "./modules/api"

  project               = var.project
  stage                 = var.stage
  domain                = var.domain
  zone_id               = data.aws_route53_zone.primary.zone_id
  acm_cert_arn          = aws_acm_certificate_validation.wildcard.certificate_arn
  cors_origin           = "https://app.${var.domain}"
  user_pool_id          = module.auth.user_pool_id
  user_pool_client_id   = module.auth.user_pool_client_id
  ddb_table_name        = module.data.table_name
  ddb_table_arn         = module.data.table_arn
  anthropic_secret_arn  = data.aws_secretsmanager_secret.anthropic.arn
  anthropic_secret_name = data.aws_secretsmanager_secret.anthropic.name
  portal_secret_arn     = data.aws_secretsmanager_secret.portal.arn
  portal_secret_name    = data.aws_secretsmanager_secret.portal.name
  claude_model          = var.claude_model
  lambda_artifacts_path = var.lambda_artifacts_path
  admin_emails          = var.admin_emails
  waitlist_notify_email = var.waitlist_notify_email
}

# ---- Static sites ----
module "marketing" {
  source = "./modules/static-site"

  project      = var.project
  stage        = var.stage
  name         = "marketing"
  fqdn         = var.domain
  zone_id      = data.aws_route53_zone.primary.zone_id
  acm_cert_arn = aws_acm_certificate_validation.wildcard.certificate_arn
  spa_fallback = false
  bucket_name  = "${var.project}-marketing-${data.aws_caller_identity.current.account_id}"
}

module "web_app" {
  source = "./modules/static-site"

  project      = var.project
  stage        = var.stage
  name         = "web-app"
  fqdn         = "app.${var.domain}"
  zone_id      = data.aws_route53_zone.primary.zone_id
  acm_cert_arn = aws_acm_certificate_validation.wildcard.certificate_arn
  spa_fallback = true
  bucket_name  = "${var.project}-web-app-${data.aws_caller_identity.current.account_id}"
}

# ---- GitHub OIDC role for path-filtered deploy workflows ----
module "github_oidc_role" {
  source = "./modules/github-oidc-role"

  project                    = var.project
  github_owner               = var.github_owner
  github_repo                = var.github_repo
  marketing_bucket_arn       = module.marketing.bucket_arn
  web_app_bucket_arn         = module.web_app.bucket_arn
  marketing_distribution_arn = module.marketing.distribution_arn
  web_app_distribution_arn   = module.web_app.distribution_arn
}

# Closed-beta: cross-module wire — Cognito's user pool needs permission to
# invoke the PreSignUp Lambda. Lives here to break the api ↔ auth cycle.
resource "aws_lambda_permission" "cognito_invoke_presignup" {
  statement_id  = "AllowExecutionFromCognitoPreSignUp"
  action        = "lambda:InvokeFunction"
  function_name = module.api.presignup_function_arn
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = module.auth.user_pool_arn
}

# ---- IX-1: AWS Budgets cost alerts ----
module "cost" {
  source = "./modules/cost"

  project     = var.project
  stage       = var.stage
  alert_email = var.alert_email
}
