locals {
  # IX-2: tags applied to every resource. The base set is project-wide and
  # `Component` is layered on top per aliased provider below so Cost Explorer
  # / Budgets can slice by either Project or Component.
  base_tags = {
    Project    = var.project
    Stage      = var.stage
    ManagedBy  = "terraform"
    CostCenter = var.cost_center
    Owner      = var.owner
  }
}

# IX-2 phase 1: default provider — used for any root-level resources we
# create directly (the wildcard ACM cert + Route 53 validation records).
# Those carry the base tags only, no Component.
provider "aws" {
  region = var.region
  default_tags {
    tags = local.base_tags
  }
}

# IX-2 phase 2: per-component aliased providers. Each module is wired to one
# of these via its `providers = {}` block so every resource it owns
# automatically picks up `Component = <name>`. The aliases here mirror the
# logical components a finance reviewer would expect to slice spending by.
#
# Why aliased providers instead of per-resource `tags = merge(...)`: keeps
# the modules themselves Component-agnostic — no module needs to know its
# own name, and a future re-shuffle (e.g., splitting `data` into `ddb` and
# `s3-state`) only edits this file.
provider "aws" {
  alias  = "api"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "api" })
  }
}

provider "aws" {
  alias  = "auth"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "auth" })
  }
}

provider "aws" {
  alias  = "data"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "data" })
  }
}

provider "aws" {
  alias  = "marketing"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "static-site-marketing" })
  }
}

provider "aws" {
  alias  = "web_app"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "static-site-web-app" })
  }
}

provider "aws" {
  alias  = "cost"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "cost" })
  }
}

provider "aws" {
  alias  = "ci"
  region = var.region
  default_tags {
    tags = merge(local.base_tags, { Component = "ci" })
  }
}

# All CloudFront / ACM resources MUST be in us-east-1 — that is also our region,
# so a single provider is enough.

data "aws_caller_identity" "current" {}
# Every lupabr record lives in the lupabr.com zone (aws_route53_zone.lupabr_com
# below), delegated from GoDaddy. The old lupabr.magj.dev records in the
# magj.dev zone are removed by the switch.
locals {
  zone_id = aws_route53_zone.lupabr_com.zone_id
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
  zone_id         = local.zone_id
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
data "aws_secretsmanager_secret" "portal" {
  name = "PORTAL_TRANSPARENCIA_TOKEN"
}

# ---- Cognito ----
# IMPORTANT: aws_cognito_user_pool_domain validates that the *parent* domain
# (var.domain) has at least one DNS A record. The marketing CloudFront alias
# provides that, so auth must be created after marketing.
module "auth" {
  source    = "./modules/auth"
  providers = { aws = aws.auth }

  project              = var.project
  stage                = var.stage
  domain               = var.domain
  zone_id              = local.zone_id
  acm_cert_arn         = aws_acm_certificate_validation.wildcard.certificate_arn
  app_callback         = "https://app.${var.domain}/"
  app_logout           = "https://app.${var.domain}/"
  marketing_url        = "https://${var.domain}/"
  presignup_lambda_arn = module.api.presignup_function_arn
  google_client_id     = var.google_client_id
  google_secret_name   = var.google_client_secret_name

  depends_on = [module.marketing]
}

# ---- DynamoDB ----
module "data" {
  source    = "./modules/data"
  providers = { aws = aws.data }

  project = var.project
  stage   = var.stage
}

# ---- Backend Lambdas + HTTP API ----
module "api" {
  source    = "./modules/api"
  providers = { aws = aws.api }

  project               = var.project
  stage                 = var.stage
  domain                = var.domain
  zone_id               = local.zone_id
  acm_cert_arn          = aws_acm_certificate_validation.wildcard.certificate_arn
  cors_origin           = "https://app.${var.domain}"
  user_pool_id          = module.auth.user_pool_id
  user_pool_client_id   = module.auth.user_pool_client_id
  ddb_table_name        = module.data.table_name
  ddb_table_arn         = module.data.table_arn
  portal_secret_arn     = data.aws_secretsmanager_secret.portal.arn
  portal_secret_name    = data.aws_secretsmanager_secret.portal.name
  bedrock_model_id      = var.bedrock_model_id
  lambda_artifacts_path = var.lambda_artifacts_path
  admin_emails          = var.admin_emails
  open_access           = var.open_access
  app_origin            = "https://app.${var.domain}"
  quota_exempt_subs     = var.quota_exempt_subs
  daily_unit_limit      = var.daily_unit_limit
  waitlist_notify_email = var.waitlist_notify_email
}

# ---- Static sites ----
module "marketing" {
  source    = "./modules/static-site"
  providers = { aws = aws.marketing }

  project      = var.project
  stage        = var.stage
  name         = "marketing"
  fqdn         = var.domain
  apex_domain  = var.domain
  zone_id      = local.zone_id
  acm_cert_arn = aws_acm_certificate_validation.wildcard.certificate_arn
  spa_fallback = false
  bucket_name  = "${var.project}-marketing-${data.aws_caller_identity.current.account_id}"
}

module "web_app" {
  source    = "./modules/static-site"
  providers = { aws = aws.web_app }

  project      = var.project
  stage        = var.stage
  name         = "web-app"
  fqdn         = "app.${var.domain}"
  apex_domain  = var.domain
  zone_id      = local.zone_id
  acm_cert_arn = aws_acm_certificate_validation.wildcard.certificate_arn
  spa_fallback = true
  bucket_name  = "${var.project}-web-app-${data.aws_caller_identity.current.account_id}"
}

# ---- GitHub OIDC role for path-filtered deploy workflows ----
module "github_oidc_role" {
  source    = "./modules/github-oidc-role"
  providers = { aws = aws.ci }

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

# Google sign-in account linking: on a first Google sign-in the PreSignUp
# trigger looks up a local user with the same verified email (ListUsers) and
# links the Google identity to it (AdminLinkProviderForUser), so one person
# keeps one sub. Root-level for the same reason as the permission above: the
# pool ARN is only known after the pool, which itself references the Lambda.
data "aws_iam_policy_document" "presignup_link" {
  statement {
    sid       = "LinkFederatedUsers"
    actions   = ["cognito-idp:ListUsers", "cognito-idp:AdminLinkProviderForUser"]
    resources = [module.auth.user_pool_arn]
  }
}

resource "aws_iam_role_policy" "presignup_link" {
  name   = "link-federated-users"
  role   = module.api.presignup_role_name
  policy = data.aws_iam_policy_document.presignup_link.json
}

# Google sign-in: the auth module reads the Google client secret at plan
# time, and PR plans run as lupabr-tf-plan (ReadOnlyAccess, which excludes
# GetSecretValue). Grant that role this one secret. It already reads the
# state, where Cognito's provider_details keep the secret anyway, so this
# widens nothing. The role belongs to infra/bootstrap; only this inline
# policy is managed here.
data "aws_secretsmanager_secret" "google" {
  name = var.google_client_secret_name
}

data "aws_iam_policy_document" "tf_plan_google_secret" {
  statement {
    sid       = "ReadGoogleClientSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [data.aws_secretsmanager_secret.google.arn]
  }
}

resource "aws_iam_role_policy" "tf_plan_google_secret" {
  name   = "read-google-client-secret"
  role   = "lupabr-tf-plan"
  policy = data.aws_iam_policy_document.tf_plan_google_secret.json
}

# ---- IX-1: AWS Budgets cost alerts ----
module "cost" {
  source    = "./modules/cost"
  providers = { aws = aws.cost }

  project     = var.project
  stage       = var.stage
  alert_email = var.alert_email
}

# ---- lupabr.com (registered at GoDaddy, DNS delegated to Route 53) ----
# var.domain serves from this zone. prevent_destroy: recreating the zone assigns new nameservers, which would
# break resolution until the registrar is updated again.
resource "aws_route53_zone" "lupabr_com" {
  name    = "lupabr.com"
  comment = "lupabr.com public zone - delegated from GoDaddy"

  lifecycle {
    prevent_destroy = true
  }
}
