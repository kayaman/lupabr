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
    sid     = "BedrockInvoke"
    actions = ["bedrock:InvokeModel"]
    resources = [
      "arn:aws:bedrock:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:inference-profile/${var.bedrock_model_id}",
      "arn:aws:bedrock:*::foundation-model/${trimprefix(var.bedrock_model_id, "us.")}",
    ]
  }
  statement {
    sid     = "Secrets"
    actions = ["secretsmanager:GetSecretValue"]
    # NF PWA-5 phase 2: VAPID private key joins the secrets list only when
    # the operator has provisioned it. compact() drops empty strings so the
    # IAM policy doesn't grant access to an ARN that doesn't exist yet.
    resources = compact([
      var.portal_secret_arn,
      var.vapid_private_secret_arn,
    ])
  }
}

# /ask runs as an async job: the ask Lambda invokes itself with
# InvocationType=Event. ARN built from the name to avoid a dependency cycle
# (role -> function -> role).
data "aws_iam_policy_document" "ask_self_invoke" {
  statement {
    sid       = "AskSelfInvoke"
    actions   = ["lambda:InvokeFunction"]
    resources = ["arn:aws:lambda:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:function:${var.project}-${var.stage}-ask"]
  }
}

resource "aws_iam_role_policy" "ask_self_invoke" {
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.ask_self_invoke.json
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

# NF-F-4 phase 1: dedicated public Lambda for share-token reads.
data "archive_file" "share" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/share"
  output_path = "${path.module}/.builds/share.zip"
}

data "archive_file" "waitlist" {
  type        = "zip"
  source_dir  = "${var.lambda_artifacts_path}/waitlist"
  output_path = "${path.module}/.builds/waitlist.zip"
}

locals {
  common_env = {
    DDB_TABLE        = var.ddb_table_name
    PORTAL_SECRET_ID = var.portal_secret_name
    CORS_ORIGIN      = var.cors_origin
    BEDROCK_MODEL_ID = var.bedrock_model_id
    # NF PWA-5: empty until a VAPID keypair is generated. Conversations
    # Lambda's GET /push/vapid-public-key returns 503 when this is empty,
    # which the frontend interprets as "feature disabled".
    VAPID_PUBLIC_KEY = var.vapid_public_key
    # NF PWA-5 phase 2: secret name (not ARN) — getSecretString() in the
    # Lambda treats a missing/empty value as "feature off" and skips the
    # push fanout entirely. Safe to deploy with default "".
    VAPID_PRIVATE_SECRET_ID = var.vapid_private_secret_name
    # NF-F-4 phase 1: feature-flag the share routes. Conversations Lambda
    # mints/revokes; share Lambda gates the public read. Stringly-typed so
    # Lambda env marshalling stays unambiguous.
    PUBLIC_LINKS_ENABLED = var.public_links_enabled ? "true" : "false"
    # NF-F-4 phase 1: origin embedded into the minted share URL the
    # conversations Lambda returns to the user.
    APP_ORIGIN = var.app_origin
    # Access gate: OPEN_ACCESS=true lets every signed-in user through;
    # otherwise only ADMIN_EMAILS (the closed-beta fallback).
    OPEN_ACCESS  = var.open_access ? "true" : "false"
    ADMIN_EMAILS = var.admin_emails
    # Cognito subs with no daily /ask limit (see lib/quota.ts).
    QUOTA_EXEMPT_SUBS = var.quota_exempt_subs
    # Daily per-user budget in weighted token units (lib/quota.ts).
    DAILY_UNIT_LIMIT = tostring(var.daily_unit_limit)
  }
}

resource "aws_lambda_function" "ask" {
  function_name    = "${var.project}-${var.stage}-ask"
  role             = aws_iam_role.lambda.arn
  handler          = "index.handler"
  runtime          = "nodejs22.x"
  filename         = data.archive_file.ask.output_path
  source_code_hash = data.archive_file.ask.output_base64sha256
  memory_size      = 1024
  # POST /ask returns 202 within API Gateway's 30s limit; the async
  # self-invocation that does the work gets the full 90s.
  timeout                        = 90
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 20 # VIII-1: bound cost + isolate from runaway

  tracing_config { # VIII-3
    mode = "Active"
  }

  environment {
    variables = local.common_env
  }
}

# The job handler records every failure on the job row itself, so Lambda's
# automatic async retries would only re-run (and re-bill) a failed answer.
resource "aws_lambda_function_event_invoke_config" "ask" {
  function_name                = aws_lambda_function.ask.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 300
}

resource "aws_lambda_function" "conversations" {
  function_name                  = "${var.project}-${var.stage}-conversations"
  role                           = aws_iam_role.lambda.arn
  handler                        = "index.handler"
  runtime                        = "nodejs22.x"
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
  runtime          = "nodejs22.x"
  filename         = data.archive_file.presignup.output_path
  source_code_hash = data.archive_file.presignup.output_base64sha256
  memory_size      = 256
  timeout          = 5
  architectures    = ["arm64"]

  environment {
    variables = {
      DDB_TABLE    = var.ddb_table_name
      OPEN_ACCESS  = var.open_access ? "true" : "false"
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
  runtime                        = "nodejs22.x"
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

# NF-F-4 phase 1: dedicated public share Lambda. Mirrors the trending shape:
# narrow IAM, tight memory/timeout, reserved concurrency caps blast radius.
# Splitting from the conversations Lambda keeps the JWT-protected user-state
# surface unreachable from the public route.
resource "aws_iam_role" "share" {
  name               = "${var.project}-${var.stage}-share"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_iam_role_policy_attachment" "share_logs" {
  role       = aws_iam_role.share.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Read-only DDB. The share Lambda reads SHARE# (token detail), CONV#
# (conversation row + messages), and that's it — never writes, never
# touches USER# rows.
data "aws_iam_policy_document" "share_runtime" {
  statement {
    sid       = "DDBReadOnly"
    actions   = ["dynamodb:GetItem", "dynamodb:Query"]
    resources = [var.ddb_table_arn]
  }
}

resource "aws_iam_role_policy" "share_runtime" {
  role   = aws_iam_role.share.id
  policy = data.aws_iam_policy_document.share_runtime.json
}

resource "aws_lambda_function" "share" {
  function_name                  = "${var.project}-${var.stage}-share"
  role                           = aws_iam_role.share.arn
  handler                        = "index.handler"
  runtime                        = "nodejs22.x"
  filename                       = data.archive_file.share.output_path
  source_code_hash               = data.archive_file.share.output_base64sha256
  memory_size                    = 256
  timeout                        = 5
  architectures                  = ["arm64"]
  reserved_concurrent_executions = 10

  tracing_config {
    mode = "Active"
  }

  environment {
    variables = {
      DDB_TABLE            = var.ddb_table_name
      PUBLIC_LINKS_ENABLED = var.public_links_enabled ? "true" : "false"
    }
  }
}

resource "aws_cloudwatch_log_group" "share" {
  name              = "/aws/lambda/${aws_lambda_function.share.function_name}"
  retention_in_days = 30
}

# NF-F-4 phase 1 (spec §7): scraper / enumeration alarm. Public Lambdas
# normally see ~0 4xx — most legit readers land on a valid token. A 4xx
# flood is the canonical signal of someone hammering token guesses or a
# DDoS. 5-min window matches the spec; 50/min threshold is conservative
# for our v1 scale and is easy to bump later.
resource "aws_cloudwatch_metric_alarm" "share_4xx_burst" {
  alarm_name          = "${var.project}-${var.stage}-share-4xx-burst"
  alarm_description   = "Public share Lambda returning >50 4xx/min for 5 min — token enumeration or scraper."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 5
  threshold           = 50
  treat_missing_data  = "notBreaching"

  metric_name = "4XXError"
  namespace   = "AWS/ApiGateway"
  period      = 60
  statistic   = "Sum"

  dimensions = {
    ApiId    = aws_apigatewayv2_api.this.id
    Resource = "/share/{token}"
    Stage    = aws_apigatewayv2_stage.default.name
    Method   = "GET"
  }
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
  runtime                        = "nodejs22.x"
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
    # NF-D-1: trending is public + read by both the marketing and app origins.
    # localhost origins: local dev calls the prod API directly (no Vite proxy).
    allow_origins = [var.cors_origin, "https://${var.domain}", "http://localhost:5173", "http://localhost:5174"]
    allow_methods = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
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

# NF-F-4 phase 1: integration for the public share Lambda.
resource "aws_apigatewayv2_integration" "share" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.share.invoke_arn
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

# NF-F-4 phase 1: public read of a share-token. NO JWT — the token itself
# is the auth credential. Per-route throttle is configured on the stage
# resource further down.
resource "aws_apigatewayv2_route" "share_get" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /share/{token}"
  target             = "integrations/${aws_apigatewayv2_integration.share.id}"
  authorization_type = "NONE"
}

resource "aws_lambda_permission" "share" {
  statement_id  = "AllowExecutionFromAPIGatewayShare"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.share.function_name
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

# Poll the async /ask job. Same Lambda; the key is the Idempotency-Key the
# client sent (or the jobId returned by POST /ask).
resource "aws_apigatewayv2_route" "ask_job" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /ask/{key}"
  target             = "integrations/${aws_apigatewayv2_integration.ask.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# Today's token budget for the usage meter. Served by the ask Lambda,
# which owns the budget logic.
resource "aws_apigatewayv2_route" "usage" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /usage"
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

# NF-F-4 phase 1: per-conversation share-token mint + revoke. JWT-protected
# (only the owner can mint or revoke their own conversation's tokens).
resource "aws_apigatewayv2_route" "conversations_share_mint" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "POST /conversations/{id}/share"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_route" "conversations_share_revoke" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "DELETE /conversations/{id}/share/{token}"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

# NF-F-4 phase 2: GET /shares — list the caller's active share tokens for the
# sidebar "Compartilhados" section. Same Lambda as the mint/revoke routes; the
# handler returns 503 unless PUBLIC_LINKS_ENABLED=true.
resource "aws_apigatewayv2_route" "shares_list" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "GET /shares"
  target             = "integrations/${aws_apigatewayv2_integration.conversations.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  # NF-F-4 phase 1 (spec §7): per-route throttle on the public share read.
  # 20 burst / 10 sustained per the spec — same shape as we'd want for
  # /trending if it ever gets abused. Other routes inherit the AWS default
  # (10 000 burst / 5 000 sustained) which is fine for JWT-protected paths.
  route_settings {
    route_key              = "GET /share/{token}"
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }

  # API Gateway rejects an UpdateStage that references a route_key the
  # service can't yet see. Without this explicit edge, Terraform schedules
  # the route creation and the stage update in parallel and the latter
  # races ahead — see the failed apply on PR #51 (run 25640405875). The
  # route_key string in route_settings doesn't create an interpolation
  # dependency, so we have to spell it out.
  depends_on = [aws_apigatewayv2_route.share_get]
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

# ---- Custom domain: api.<domain> ----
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
