# Origin S3 bucket — private, accessed only via CloudFront OAC.
# NOTE: OAC names carry a "-2" suffix because the original
# "lupabr-{marketing,web-app}-oac" controls survived the Dec 2026 teardown
# but are not returned by ListOriginAccessControls, so they can neither be
# imported nor deleted by name. The orphans are harmless (account-level,
# unattached, free); delete them manually if they ever become listable.
resource "aws_s3_bucket" "this" {
  bucket = var.bucket_name
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket                  = aws_s3_bucket.this.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_cloudfront_origin_access_control" "this" {
  name                              = "${var.project}-${var.name}-oac2"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# SPA fallback function — rewrites any non-asset request to /index.html.
resource "aws_cloudfront_function" "spa_rewrite" {
  count   = var.spa_fallback ? 1 : 0
  name    = "${var.project}-${var.name}-spa-rewrite"
  runtime = "cloudfront-js-2.0"
  comment = "Serve /index.html for paths without a file extension (SPA fallback)"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var req = event.request;
      var uri = req.uri;
      if (uri.endsWith('/')) {
        req.uri = uri + 'index.html';
      } else if (!uri.includes('.')) {
        req.uri = '/index.html';
      }
      return req;
    }
  EOT
}

# II-2: viewer-response function injects modern security headers on every
# response. Mozilla Observatory grade A+ target.
resource "aws_cloudfront_function" "security_headers" {
  name    = "${var.project}-${var.name}-security-headers"
  runtime = "cloudfront-js-2.0"
  comment = "Inject HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var resp = event.response;
      var h = resp.headers;
      h['strict-transport-security'] = { value: 'max-age=63072000; includeSubDomains; preload' };
      h['x-content-type-options']    = { value: 'nosniff' };
      h['x-frame-options']           = { value: 'DENY' };
      h['referrer-policy']           = { value: 'strict-origin-when-cross-origin' };
      h['permissions-policy']        = { value: 'geolocation=(), camera=(), microphone=(self), interest-cohort=()' };
      h['content-security-policy']   = { value:
        "default-src 'self'; " +
        "script-src 'self'; " +
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src 'self' https://fonts.gstatic.com data:; " +
        "img-src 'self' data: https:; " +
        "connect-src 'self' https://api.${var.apex_domain} https://auth.${var.apex_domain} https://*.amazoncognito.com https://cognito-idp.us-east-1.amazonaws.com; " +
        "frame-ancestors 'none'; " +
        "base-uri 'self'; " +
        "form-action 'self' https://auth.${var.apex_domain}"
      };
      return resp;
    }
  EOT
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  http_version        = "http2and3"
  price_class         = "PriceClass_100"
  aliases             = [var.fqdn]

  origin {
    domain_name              = aws_s3_bucket.this.bucket_regional_domain_name
    origin_id                = "s3-origin"
    origin_access_control_id = aws_cloudfront_origin_access_control.this.id
  }

  default_cache_behavior {
    target_origin_id       = "s3-origin"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized

    dynamic "function_association" {
      for_each = var.spa_fallback ? [1] : []
      content {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.spa_rewrite[0].arn
      }
    }

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.security_headers.arn
    }
  }

  # Long-cache behaviour for hashed assets (Vite emits /assets/* with content hashes)
  ordered_cache_behavior {
    path_pattern           = "/assets/*"
    target_origin_id       = "s3-origin"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6"

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.security_headers.arn
    }
  }

  # SPA fallback: any 403/404 from S3 is rewritten to 200 /index.html so that
  # client-side routing can take over. Marketing has no SPA fallback — let
  # CloudFront return the native 403/404.
  dynamic "custom_error_response" {
    for_each = var.spa_fallback ? [403, 404] : []
    content {
      error_code            = custom_error_response.value
      response_code         = 200
      response_page_path    = "/index.html"
      error_caching_min_ttl = 0
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.acm_cert_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }
}

data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "AllowCloudFrontOAC"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.this.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket.json
}

resource "aws_route53_record" "alias" {
  zone_id = var.zone_id
  name    = var.fqdn
  type    = "A"
  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "alias_aaaa" {
  zone_id = var.zone_id
  name    = var.fqdn
  type    = "AAAA"
  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}
