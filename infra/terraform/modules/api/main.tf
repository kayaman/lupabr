data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

# ---- Lambda execution role ----
data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${var.project}-${var.stage}-lambda"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# VIII-3: X-Ray tracing requires the daemon-write managed policy.
resource "aws_iam_role_policy_attachment" "xray" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess"
}

data "aws_iam_policy_document" "runtime" {
  statement {
    sid = "DDB"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem",
    ]
    resources = [
      var.ddb_table_arn,
      "${var.ddb_table_arn}/index/*",
    ]
  }
  statement {
    sid     = "Secrets"
    actions = ["secretsmanager:GetSecretValue"]
    # NF PWA-5 phase 2: VAPID private key joins the secrets list only when
    # the operator has provisioned it. compact() drops empty strings so the
    # IAM policy doesn't grant access to an ARN that doesn't exist yet.
    resources = compact([
      var.anthropic_secret_arn,
      var.portal_secret_arn,
      var.vapid_private_secret_arn,
    ])
  }
}

resource "aws_iam_role_policy" "runtime" {
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.runtime.json
}

# Closed-beta: PreSignUp Lambda only needs to GetItem on ALLOW#* keys.
data "aws_iam_policy_document" "presignup_runtime" {
  statement {
    sid       = "DDBAllowlistRead"
    actions   = ["dynamodb:GetItem"]
    resources = [var.ddb_table_arn]
  }
}

# ---- Lambda zips (built by `npm run build:backend` before terraform apply) ----
data "archive_file" "ask" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/ask"
  output_path = "${path.module}/.builds/ask.zip"
}

data "archive_file" "conversations" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/conversations"
  output_path = "${path.module}/.builds/conversations.zip"
}

data "archive_file" "presignup" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/presignup"
  output_path = "${path.module}/.builds/presignup.zip"
}

data "archive_file" "trending" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/trending"
  output_path = "${path.module}/.builds/trending.zip"
}

data "archive_file" "waitlist" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/waitlist"
  output_path = "${path.module}/.builds/waitlist.zip"
}

locals {
  common_env = {
    DDB_TABLE           = var.ddb_table_name
    ANTHROPIC_SECRET_ID = var.anthropic_secret_name
    PORTAL_SECRET_ID    = var.portal_secret_name
    CORS_ORIGIN         = var.cors_origin
    CLAUDE_MODEL        = var.claude_model
    # NF PWA-5: empty until a VAPID keypair is generated. Conversations
    # Lambda's GET /push/vapid-public-key returns 503 when this is empty,
    # which the frontend interprets as "feature disabled".
    VAPID_PUBLIC_KEY = var.vapid_public_key
    # NF PWA-5 phase 2: secret name (not ARN) — getSecretString() in the
    # Lambda treats a missing/empty value as "feature off" and skips the
    # push fanout entirely. Safe to deploy with default "".
    VAPID_PRIVATE_SECRET_ID = var.vapid_private_secret_name
    # Admin-only beta: ask/handler checks JWT email claim against this list.
    ADMIN_EMAILS = var.admin_emails
  }
}

resource "aws_lambda_function" "ask" {
  function_name                  = "${var.project}-${var.stage}-ask"
  role                           = aws_iam_role.lambda.arn
  handler                        = "index.handler"
  runtime                        = "nodejs20.x"
  filename                       = data.archive_file.ask.output_path
  source_code_hash               = data.archive_file.ask.output_base64sha256
  memory_size                    = 1024
  timeout                        = 60
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 20 # VIII-1: bound cost + isolate from runaway

  tracing_config { # VIII-3
    mode = "Active"
  }

  environment {
    variables = local.common_env
  }
}

resource "aws_lambda_function" "conversations" {
  function_name                  = "${var.project}-${var.stage}-conversations"
  role                           = aws_iam_role.lambda.arn
  handler                        = "index.handler"
  runtime                        = "nodejs20.x"
  filename                       = data.archive_file.conversations.output_path
  source_code_hash               = data.archive_file.conversations.output_base64sha256
  memory_size                    = 512
  timeout                        = 15
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 10 # VIII-1

  tracing_config { # VIII-3
    mode = "Active"
  }

  environment {
    variables = local.common_env
  }
}

resource "aws_cloudwatch_log_group" "ask" {
  name              = "/aws/lambda/${aws_lambda_function.ask.function_name}"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "conversations" {
  name              = "/aws/lambda/${aws_lambda_function.conversations.function_name}"
  retention_in_days = 30
}

# Closed-beta: PreSignUp gate Lambda. Tiny — just a DDB GetItem twice.
resource "aws_iam_role" "presignup" {
  name               = "${var.project}-${var.stage}-presignup"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_iam_role_policy_attachment" "presignup_logs" {
  role       = aws_iam_role.presignup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "presignup_runtime" {
  role   = aws_iam_role.presignup.id
  policy = data.aws_iam_policy_document.presignup_runtime.json
}

resource "aws_lambda_function" "presignup" {
  function_name    = "${var.project}-${var.stage}-presignup"
  role             = aws_iam_role.presignup.arn
  handler          = "index.handler"
  runtime          = "nodejs20.x"
  filename         = data.archive_file.presignup.output_path
  source_code_hash = data.archive_file.presignup.output_base64sha256
  memory_size      = 256
  timeout          = 5
  architectures    = ["arm64"]

  environment {
    variables = {
      DDB_TABLE    = var.ddb_table_name
      ADMIN_EMAILS = var.admin_emails
    }
  }
}

resource "aws_cloudwatch_log_group" "presignup" {
  name              = "/aws/lambda/${aws_lambda_function.presignup.function_name}"
  retention_in_days = 30
}

# NOTE: aws_lambda_permission.cognito_invoke_presignup lives in root main.tf
# to avoid the api ↔ auth circular dependency (api can't import user_pool_arn
# while auth imports presignup_lambda_arn).

# NF-D-1: public, unauthenticated /trending Lambda. Read-only DDB on TREND#*.
resource "aws_iam_role" "trending" {
  name               = "${var.project}-${var.stage}-trending"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_iam_role_policy_attachment" "trending_logs" {
  role       = aws_iam_role.trending.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

data "aws_iam_policy_document" "trending_runtime" {
  statement {
    sid       = "DDBTrendRead"
    actions   = ["dynamodb:Query"]
    resources = [var.ddb_table_arn]
  }
}

resource "aws_iam_role_policy" "trending_runtime" {
  role   = aws_iam_role.trending.id
  policy = data.aws_iam_policy_document.trending_runtime.json
}

resource "aws_lambda_function" "trending" {
  function_name                  = "${var.project}-${var.stage}-trending"
  role                           = aws_iam_role.trending.arn
  handler                        = "index.handler"
  runtime                        = "nodejs20.x"
  filename                       = data.archive_file.trending.output_path
  source_code_hash               = data.archive_file.trending.output_base64sha256
  memory_size                    = 256
  timeout                        = 5
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 10

  tracing_config {
    mode = "Active"
  }

  environment {
    variables = {
      DDB_TABLE = var.ddb_table_name
    }
  }
}

resource "aws_cloudwatch_log_group" "trending" {
  name              = "/aws/lambda/${aws_lambda_function.trending.function_name}"
  retention_in_days = 30
}

# ---- Waitlist: public POST /waitlist + SNS email notifications ----
resource "aws_sns_topic" "waitlist_signups" {
  name = "${var.project}-${var.stage}-waitlist-signups"
}

resource "aws_sns_topic_subscription" "waitlist_email" {
  topic_arn = aws_sns_topic.waitlist_signups.arn
  protocol  = "email"
  endpoint  = var.waitlist_notify_email
}

resource "aws_iam_role" "waitlist" {
  name               = "${var.project}-${var.stage}-waitlist"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_iam_role_policy_attachment" "waitlist_logs" {
  role       = aws_iam_role.waitlist.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Required because the waitlist Lambda enables `tracing_config { mode = Active }`.
# Without this, the X-Ray daemon can't deliver traces.
resource "aws_iam_role_policy_attachment" "waitlist_xray" {
  role       = aws_iam_role.waitlist.name
  policy_arn = "arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess"
}

data "aws_iam_policy_document" "waitlist_runtime" {
  statement {
    sid       = "DDBWaitlistWrite"
    actions   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
    resources = [var.ddb_table_arn]
  }
  statement {
    sid       = "SNSWaitlistPublish"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.waitlist_signups.arn]
  }
}

resource "aws_iam_role_policy" "waitlist_runtime" {
  role   = aws_iam_role.waitlist.id
  policy = data.aws_iam_policy_document.waitlist_runtime.json
}

resource "aws_lambda_function" "waitlist" {
  function_name                  = "${var.project}-${var.stage}-waitlist"
  role                           = aws_iam_role.waitlist.arn
  handler                        = "index.handler"
  runtime                        = "nodejs20.x"
  filename                       = data.archive_file.waitlist.output_path
  source_code_hash               = data.archive_file.waitlist.output_base64sha256
  memory_size                    = 256
  timeout                        = 5
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 10

  tracing_config {
    mode = "Active"
  }

  environment {
    variables = {
      DDB_TABLE          = var.ddb_table_name
      WAITLIST_TOPIC_ARN = aws_sns_topic.waitlist_signups.arn
    }
  }
}

resource "aws_cloudwatch_log_group" "waitlist" {
  name              = "/aws/lambda/${aws_lambda_function.waitlist.function_name}"
  retention_in_days = 30
}

# ---- HTTP API Gateway with JWT authorizer ----
resource "aws_apigatewayv2_api" "this" {
  name          = "${var.project}-${var.stage}-api"
  protocol_type = "HTTP"
  cors_configuration {
    # NF-D-1: trending is public + read by both lupabr.com and app.lupabr.com.
    allow_origins = [var.cors_origin, "https://lupabr.com", "http://localhost:5173", "http://localhost:5174"]
    allow_methods = ["GET", "POST", "DELETE", "OPTIONS"]
    allow_headers = ["Authorization", "Content-Type", "Idempotency-Key"]
    max_age       = 600
  }
}

resource "aws_apigatewayv2_authorizer" "jwt" {
  api_id           = aws_apigatewayv2_api.this.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "cognito-jwt"
  jwt_configuration {
    audience = [var.user_pool_client_id]
    issuer   = "https://cognito-idp.${data.aws_region.current.name}.amazonaws.com/${var.user_pool_id}"
  }
}

resource "aws_apigatewayv2_integration" "ask" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.ask.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "conversations" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.conversations.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "trending" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.trending.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "waitlist" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.waitlist.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "waitlist_post" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /waitlist"
  target             = "integrations/${aws_apigatewayv2_integration.waitlist.id}"
  authorization_type = "NONE"
}

resource "aws_lambda_permission" "waitlist" {
  statement_id  = "AllowExecutionFromAPIGatewayWaitlist"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.waitlist.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

# NF-D-1: public route — no JWT.
resource "aws_apigatewayv2_route" "trending_get" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /trending"
  target             = "integrations/${aws_apigatewayv2_integration.trending.id}"
  authorization_type = "NONE"
}

resource "aws_lambda_permission" "trending" {
  statement_id  = "AllowExecutionFromAPIGatewayTrending"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.trending.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

resource "aws_apigatewayv2_route" "ask" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /ask"
  target             = "integrations/${aws_apigatewayv2_integration.ask.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# NF-C-3: POST /ask/simplify rewrites an existing answer in plain language.
# Same Lambda, same auth, branches on path inside the handler.
resource "aws_apigatewayv2_route" "ask_simplify" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /ask/simplify"
  target             = "integrations/${aws_apigatewayv2_integration.ask.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "conversations_list" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /conversations"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "conversations_get" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /conversations/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "conversations_delete" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "DELETE /conversations/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# NF-G-1: PATCH /conversations/:id { starred: boolean } — star toggle.
resource "aws_apigatewayv2_route" "conversations_patch" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "PATCH /conversations/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# NF-F-2: POST /conversations/:id/feedback { turnIndex, kind } — thumbs persistence.
resource "aws_apigatewayv2_route" "conversations_feedback" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /conversations/{id}/feedback"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# NF PWA-5: push notification subscription + VAPID public key delivery.
# All three routes hit the conversations Lambda (the user-state surface).
resource "aws_apigatewayv2_route" "push_vapid_public_key" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /push/vapid-public-key"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "push_subscribe" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /push/subscribe"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "push_unsubscribe" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "DELETE /push/subscribe"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_lambda_permission" "ask" {
  statement_id  = "AllowExecutionFromAPIGatewayAsk"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.ask.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

resource "aws_lambda_permission" "conversations" {
  statement_id  = "AllowExecutionFromAPIGatewayConversations"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.conversations.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

# ---- Custom domain api.lupabr.com ----
resource "aws_apigatewayv2_domain_name" "this" {
  domain_name = "api.${var.domain}"

  domain_name_configuration {
    certificate_arn = var.acm_cert_arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}

resource "aws_apigatewayv2_api_mapping" "this" {
  api_id      = aws_apigatewayv2_api.this.id
  domain_name = aws_apigatewayv2_domain_name.this.id
  stage       = aws_apigatewayv2_stage.default.id
}

resource "aws_route53_record" "api" {
  zone_id = var.zone_id
  name    = "api.${var.domain}"
  type    = "A"
  alias {
    name                   = aws_apigatewayv2_domain_name.this.domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.this.domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }
}
