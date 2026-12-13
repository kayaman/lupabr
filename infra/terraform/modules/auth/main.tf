resource "aws_cognito_user_pool" "this" {
  name = "${var.project}-${var.stage}"

  username_attributes = ["email"]
  # Closed-beta: phone_number is also auto-verified, enabling SMS OTP.
  auto_verified_attributes = ["email", "phone_number"]

  # NF PWA-6 phase 1: WebAuthn requires the Plus tier (Cognito's 2024
  # pricing reorg renamed "Advanced Security" → "Threat Protection" and
  # gated it behind tier upgrades). The first deploy attempt for #52
  # failed with FeatureUnavailableInTierException because the pool was
  # on Essentials. Plus is what the spec's §3 cost note (~$0.05/MAU)
  # actually buys us.
  user_pool_tier = "PLUS"

  # NF PWA-6 phase 1: Threat Protection at ENFORCED is required for
  # WebAuthn to be available as a sign-in factor. Risk: ENFORCED triggers
  # risk-based MFA on suspicious sign-ins. We land this in a low-traffic
  # window and watch the Cognito risk-score CloudWatch metric the first
  # 24h before opening the frontend PR.
  user_pool_add_ons {
    advanced_security_mode = "ENFORCED"
  }

  # Relying-party = the parent domain so a passkey created on
  # app.lupabr.magj.dev works on lupabr.magj.dev if we ever add sign-in there.
  # `preferred` UV asks for biometric/PIN when available, falls back to
  # presence-only on USB security keys without a fingerprint reader —
  # `required` would lock those users out, `discouraged` is a UX disaster.
  web_authn_configuration {
    relying_party_id  = var.domain
    user_verification = "preferred"
  }

  # MFA must be explicitly OPTIONAL: with sign_in_policy below configuring
  # first factors, the implicit default (OFF) makes the provider send
  # "turn off MFA" together with authenticator configuration to
  # SetUserPoolMfaConfig, which Cognito rejects on fresh pool creation
  # ("can't turn off MFA and configure an MFA together"). OPTIONAL keeps
  # MFA available without forcing a second factor beyond the first-factor
  # policy. (Existing-pool updates never hit this; only fresh creates do.)
  mfa_configuration = "OPTIONAL"

  # Make passkey the preferred first factor; password stays as fallback.
  # SMS-only is excluded — still used for phone verification but never as
  # a primary auth factor.
  sign_in_policy {
    allowed_first_auth_factors = ["WEB_AUTHN", "PASSWORD"]
  }

  password_policy {
    minimum_length    = 10
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  schema {
    name                = "given_name"
    attribute_data_type = "String"
    required            = false
    mutable             = true
    string_attribute_constraints {
      min_length = 0
      max_length = 80
    }
  }

  schema {
    name                = "family_name"
    attribute_data_type = "String"
    required            = false
    mutable             = true
    string_attribute_constraints {
      min_length = 0
      max_length = 80
    }
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
    recovery_mechanism {
      name     = "verified_phone_number"
      priority = 2
    }
  }

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }

  # Closed-beta gate. Validates allowlist + E.164 phone before user creation.
  lambda_config {
    pre_sign_up = var.presignup_lambda_arn
  }

  # Cognito → SNS for SMS OTP. Sandbox-mode AWS account: phone numbers must
  # be individually verified until a "production access" ticket is approved.
  sms_configuration {
    sns_caller_arn = aws_iam_role.cognito_sms.arn
    external_id    = random_uuid.sms_external_id.result
  }
}

resource "aws_cognito_user_pool_client" "app" {
  name         = "${var.project}-${var.stage}-app"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret = false

  allowed_oauth_flows                  = ["code"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = [var.app_callback]
  logout_urls                          = [var.app_logout]
  supported_identity_providers         = ["COGNITO"]

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  prevent_user_existence_errors = "ENABLED"
}

resource "aws_cognito_user_pool_domain" "this" {
  user_pool_id    = aws_cognito_user_pool.this.id
  domain          = "auth.${var.domain}"
  certificate_arn = var.acm_cert_arn
}

resource "aws_route53_record" "auth" {
  zone_id = var.zone_id
  name    = "auth.${var.domain}"
  type    = "A"
  alias {
    name                   = aws_cognito_user_pool_domain.this.cloudfront_distribution
    zone_id                = "Z2FDTNDATAQYW2" # CloudFront hosted zone (fixed)
    evaluate_target_health = false
  }
}
