terraform {
  required_version = ">= 1.9.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project   = "lupabr"
      ManagedBy = "terraform"
      Stack     = "bootstrap"
    }
  }
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "github_owner" {
  type        = string
  description = "GitHub user/org owning the repo (e.g. kayaman)"
}

variable "github_repo" {
  type        = string
  description = "GitHub repo name (e.g. lupabr)"
}

variable "state_bucket" {
  type    = string
  default = "lupabr-tf-state"
}

variable "lock_table" {
  type    = string
  default = "lupabr-tf-lock"
}

# ---- Terraform state bucket ----
resource "aws_s3_bucket" "state" {
  bucket = var.state_bucket
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ---- Lock table ----
resource "aws_dynamodb_table" "lock" {
  name         = var.lock_table
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "LockID"
  attribute {
    name = "LockID"
    type = "S"
  }
}

# ---- GitHub OIDC provider ----
# Account-wide and likely already exists (other repos may use it). Reference, don't create.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

# ---- Bootstrap admin role (used by deploy-backend.yml on main only) ----
# I-1: trust policy restricted to refs/heads/main. PR-time `terraform plan`
# uses the read-only `lupabr-tf-plan` role below.
data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "trust_main" {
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
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${var.github_owner}/${var.github_repo}:ref:refs/heads/main",
      ]
    }
  }
}

resource "aws_iam_role" "bootstrap_admin" {
  name               = "lupabr-bootstrap-admin"
  assume_role_policy = data.aws_iam_policy_document.trust_main.json
}

# Broad permissions intentional: this role applies the main Terraform stack,
# which provisions Cognito, IAM, Lambda, CloudFront, Route53, Secrets, DDB, S3.
resource "aws_iam_role_policy_attachment" "bootstrap_admin" {
  role       = aws_iam_role.bootstrap_admin.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# ---- I-2: PR-time read-only role for terraform plan ----
data "aws_iam_policy_document" "trust_pr" {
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
        "repo:${var.github_owner}/${var.github_repo}:pull_request",
      ]
    }
  }
}

resource "aws_iam_role" "tf_plan" {
  name               = "lupabr-tf-plan"
  assume_role_policy = data.aws_iam_policy_document.trust_pr.json
}

resource "aws_iam_role_policy_attachment" "tf_plan_readonly" {
  role       = aws_iam_role.tf_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Plan needs to write the state lock + read state. Add a small inline policy.
data "aws_iam_policy_document" "tf_plan_state" {
  statement {
    sid       = "StateRead"
    actions   = ["s3:GetObject", "s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
  }
  statement {
    sid       = "LockReadWrite"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.lock.arn]
  }
}

resource "aws_iam_role_policy" "tf_plan_state" {
  role   = aws_iam_role.tf_plan.id
  name   = "tf-plan-state-access"
  policy = data.aws_iam_policy_document.tf_plan_state.json
}

output "state_bucket" { value = aws_s3_bucket.state.bucket }
output "lock_table" { value = aws_dynamodb_table.lock.name }
output "oidc_provider_arn" { value = data.aws_iam_openid_connect_provider.github.arn }
output "bootstrap_role_arn" { value = aws_iam_role.bootstrap_admin.arn }
output "tf_plan_role_arn" { value = aws_iam_role.tf_plan.arn }
output "account_id" { value = data.aws_caller_identity.current.account_id }
