data "aws_caller_identity" "current" {}

# OIDC provider was created by infra/bootstrap. Reference it.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${var.github_owner}/${var.github_repo}:ref:refs/heads/main",
        "repo:${var.github_owner}/${var.github_repo}:pull_request",
      ]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name               = "${var.project}-deploy"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# Static-site sync + CloudFront invalidate
data "aws_iam_policy_document" "static_sites" {
  statement {
    sid     = "S3Sync"
    actions = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket", "s3:GetObject"]
    resources = [
      var.marketing_bucket_arn,
      "${var.marketing_bucket_arn}/*",
      var.web_app_bucket_arn,
      "${var.web_app_bucket_arn}/*",
    ]
  }
  statement {
    sid       = "CloudFrontInvalidate"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetDistribution"]
    resources = [var.marketing_distribution_arn, var.web_app_distribution_arn]
  }
}

resource "aws_iam_role_policy" "static_sites" {
  role   = aws_iam_role.deploy.id
  name   = "static-sites"
  policy = data.aws_iam_policy_document.static_sites.json
}

# Backend deploys still need broader perms (terraform apply touches Lambda, IAM, etc.).
# Attach AdministratorAccess to keep bootstrap-equivalent capabilities for the same role
# OR keep this lean and let `deploy-backend.yml` continue assuming `lupabr-bootstrap-admin`
# from infra/bootstrap. We pick the latter — this role is for static-site deploys only.
