# Closed-beta phone OTP — Cognito → SNS publish role.
#
# Cognito requires a role that it can assume (with sts:ExternalId) to publish
# SMS via SNS. Per AWS docs the policy resource scope must be wildcard for
# transactional SMS; ExternalId provides the trust binding.

resource "random_uuid" "sms_external_id" {}

data "aws_iam_policy_document" "cognito_sms_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["cognito-idp.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = [random_uuid.sms_external_id.result]
    }
  }
}

resource "aws_iam_role" "cognito_sms" {
  name               = "${var.project}-${var.stage}-cognito-sms"
  assume_role_policy = data.aws_iam_policy_document.cognito_sms_trust.json
}

data "aws_iam_policy_document" "cognito_sms_publish" {
  statement {
    sid       = "PublishSMS"
    actions   = ["sns:Publish"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "cognito_sms_publish" {
  role   = aws_iam_role.cognito_sms.id
  name   = "publish-sms"
  policy = data.aws_iam_policy_document.cognito_sms_publish.json
}
